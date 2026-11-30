import { S3Client, CreateBucketCommand } from '@aws-sdk/client-s3';
import { resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

const prefix = `nestjs-boilerplate-test-${process.pid}-${randomBytes(3).toString('hex')}`;
const names: string[] = [];
function docker(...args: string[]): string {
    return execFileSync('docker', args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
}
function start(
    service: string,
    image: string,
    args: string[],
    ports: number[],
    command: string[] = [],
): string {
    const name = `${prefix}-${service}`;
    names.push(name);
    docker(
        'run',
        '--pull=missing',
        '--rm',
        '-d',
        '--name',
        name,
        ...ports.flatMap((port) => ['-p', `127.0.0.1::${port}`]),
        ...args,
        image,
        ...command,
    );
    return name;
}
function port(name: string, value: number): string {
    return docker('port', name, `${value}/tcp`).split(':').at(-1)!;
}
async function waitUntil(
    check: () => Promise<unknown> | unknown,
): Promise<void> {
    for (let attempt = 0; attempt < 120; attempt++) {
        try {
            if (await check()) return;
        } catch {
            /* service is still starting */
        }
        await setTimeout(250);
    }
    throw new Error('Isolated test service failed to become ready');
}
function cleanup(): void {
    for (const name of names.reverse()) {
        try {
            docker('rm', '-f', name);
        } catch {
            /* already removed */
        }
    }
}

async function main(): Promise<void> {
    const password = randomBytes(24).toString('hex');
    console.log(
        'Starting isolated PostgreSQL, Redis, Mailpit, and MinIO test services...',
    );
    try {
        const postgres = start(
            'postgres',
            'postgres:16-alpine',
            [
                '--tmpfs',
                '/var/lib/postgresql/data',
                '-e',
                'POSTGRES_USER=boilerplate',
                '-e',
                `POSTGRES_PASSWORD=${password}`,
                '-e',
                'POSTGRES_DB=boilerplate_nest_test',
            ],
            [5432],
        );
        const redis = start('redis', 'redis:7', [], [6379]);
        const mail = start('mail', 'axllent/mailpit:latest', [], [1025, 8025]);
        const minio = start(
            'minio',
            'tobi312/minio:alpine-RELEASE.2025-09-07T16-13-09Z',
            [
                '-e',
                'MINIO_ROOT_USER=boilerplate',
                '-e',
                `MINIO_ROOT_PASSWORD=${password}`,
            ],
            [9000],
            ['server', '/data'],
        );
        const minioUrl = `http://127.0.0.1:${port(minio, 9000)}`;
        await waitUntil(
            async () => (await fetch(`${minioUrl}/minio/health/ready`)).ok,
        );
        const s3 = new S3Client({
            endpoint: minioUrl,
            region: 'us-east-1',
            forcePathStyle: true,
            credentials: {
                accessKeyId: 'boilerplate',
                secretAccessKey: password,
            },
        });
        await s3.send(new CreateBucketCommand({ Bucket: 'profile-pictures' }));
        s3.destroy();
        await waitUntil(() =>
            docker(
                'exec',
                postgres,
                'pg_isready',
                '-U',
                'boilerplate',
                '-d',
                'boilerplate_nest_test',
            ).includes('accepting connections'),
        );
        await waitUntil(
            () => docker('exec', redis, 'redis-cli', 'ping') === 'PONG',
        );
        const mailUrl = `http://127.0.0.1:${port(mail, 8025)}`;
        await waitUntil(
            async () => (await fetch(`${mailUrl}/api/v1/messages`)).ok,
        );
        const databaseUrl = `postgresql://boilerplate:${password}@127.0.0.1:${port(postgres, 5432)}/boilerplate_nest_test`;
        const environment = {
            ...process.env,
            NODE_ENV: 'test',
            API_KEY: '',
            BOILERPLATE_ISOLATED_TESTS: 'true',
            DATABASE_URL: databaseUrl,
            TEST_DATABASE_URL: databaseUrl,
            TEST_MINIO_URL: minioUrl,
            TEST_MINIO_SECRET: password,
            ...(process.argv.includes('--parity')
                ? {
                      TEST_NEST_DATABASE_URL: databaseUrl.replace(
                          '/boilerplate_test',
                          '/boilerplate_nest_test',
                      ),
                  }
                : {}),
            REDIS_URL: `redis://127.0.0.1:${port(redis, 6379)}`,
            JWT_SECRET: randomBytes(32).toString('hex'),
            CORS_ORIGINS: 'https://client.example.com',
            SMTP_HOST: '127.0.0.1',
            SMTP_PORT: port(mail, 1025),
            SMTP_FROM: 'no-reply@example.com',
            AUTH_VERIFY_EMAIL_URL: 'https://client.example.com/verify-email',
            AUTH_RESET_PASSWORD_URL:
                'https://client.example.com/reset-password',
            MINIO_ENDPOINT: minioUrl,
            MINIO_PUBLIC_ENDPOINT: minioUrl,
            MINIO_ACCESS_KEY: 'boilerplate',
            MINIO_SECRET_KEY: password,
            MINIO_PROFILE_PICTURE_BUCKET: 'profile-pictures',
            TEST_REDIS_URL: `redis://127.0.0.1:${port(redis, 6379)}`,
            TEST_SMTP_PORT: port(mail, 1025),
            TEST_MAILPIT_URL: mailUrl,
        };
        execFileSync(
            process.execPath,
            ['node_modules/prisma/build/index.js', 'db', 'push'],
            {
                env: environment,
                stdio: 'inherit',
            },
        );
        execFileSync('npm', ['run', 'build'], {
            env: environment,
            stdio: 'inherit',
        });
        const result = await new Promise<number>((resolve, reject) => {
            const child = spawn(
                'npm',
                ['run', 'test:e2e', '--', '--runInBand'],
                {
                    env: environment,
                    stdio: 'inherit',
                },
            );
            child.once('error', reject);
            child.once('exit', (code) => resolve(code ?? 1));
        });
        process.exitCode = result;
    } finally {
        cleanup();
    }
}

void main().catch(() => {
    console.error(
        'Isolated test run failed. See the service, API, or browser output above.',
    );
    process.exitCode = 1;
});
