import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { AppModule } from '../src/app.module';
import { configureApplication } from '../src/configure-application';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/core/redis.service';
import { UsersService } from '../src/users/users.service';
const isolated =
    process.env.BOILERPLATE_ISOLATED_TESTS === 'true' &&
    process.env.TEST_DATABASE_URL?.includes('/boilerplate_nest_test');
(isolated ? describe : describe.skip)(
    'standalone Nest API with disposable services',
    () => {
        let app: INestApplication,
            prisma: PrismaService,
            token: string,
            adminId: string;
        const password = 'StrongTestPassword1!',
            origin = 'https://client.example.com';
        beforeAll(async () => {
            const module = await Test.createTestingModule({
                imports: [AppModule],
            }).compile();
            app = module.createNestApplication({ logger: false });
            configureApplication(app);
            await app.init();
            prisma = app.get(PrismaService);
        });
        beforeEach(async () => {
            await prisma.activityLog.deleteMany();
            await prisma.user.deleteMany();
            await prisma.userArchive.deleteMany();
            await prisma.userCredentialsArchive.deleteMany();
            await prisma.userRoleBindingArchive.deleteMany();
            await prisma.role.deleteMany();
            await app.get(RedisService).client.flushDb();
            const user = await prisma.user.create({
                data: {
                    FirstName: 'Admin',
                    DisplayName: 'Admin',
                    LastName: '',
                    Email: 'admin@example.com',
                    Username: 'admin',
                    SystemRole: 'admin',
                    EmailVerifiedAt: new Date(),
                    UserCredentials: {
                        create: {
                            PasswordHash: await bcrypt.hash(password, 4),
                            ResetPassword: false,
                        },
                    },
                },
            });
            adminId = user.Id;
            token = (
                await request(app.getHttpServer())
                    .post('/api/auth/login')
                    .set('Origin', origin)
                    .send({ username: 'admin@example.com', password })
                    .expect(200)
            ).body.token;
        });
        afterAll(async () => {
            await app?.close();
        });
        const auth = () => ({ Authorization: `Bearer ${token}` });
        it('guards protected routes and removes the duplicate token transport', async () => {
            await request(app.getHttpServer())
                .get('/api/auth/profile')
                .expect(401);
            await request(app.getHttpServer())
                .get('/api/auth/profile')
                .set(auth())
                .expect(200);
            for (const route of ['login', 'refresh', 'logout'])
                await request(app.getHttpServer())
                    .post('/api/auth/token/' + route)
                    .send({})
                    .expect(404);
            await request(app.getHttpServer())
                .get('/api/auth/token/me')
                .expect(404);
        });
        it('rotates one device refresh token atomically', async () => {
            const login = await request(app.getHttpServer())
                .post('/api/auth/mobile/login')
                .send({
                    Username: 'admin@example.com',
                    Password: password,
                    DeviceId: 'phone',
                })
                .expect(200);
            const results = await Promise.all(
                [0, 1].map(() =>
                    request(app.getHttpServer())
                        .post('/api/auth/mobile/refresh')
                        .send({
                            DeviceId: 'phone',
                            RefreshToken: login.body.refreshToken,
                        }),
                ),
            );
            expect(results.map((row) => row.status).sort()).toEqual([200, 401]);
        });
        it('persists consent and returns a real signed MinIO picture URL', async () => {
            await request(app.getHttpServer())
                .post('/api/auth/accept-terms-policy')
                .set(auth())
                .send({})
                .expect(201);
            const check = await request(app.getHttpServer())
                .get('/api/auth/check')
                .set(auth())
                .expect(200);
            expect(check.body.isTermsAccepted).toBe(true);
            const content = Buffer.from('png');
            const upload = await request(app.getHttpServer())
                .post('/api/users/upload-profile-picture')
                .set(auth())
                .attach('file', content, {
                    filename: 'image.png',
                    contentType: 'image/png',
                })
                .expect(201);
            expect(upload.body.url).toContain('X-Amz-Signature');
            const file = await fetch(upload.body.url);
            expect(Buffer.from(await file.arrayBuffer())).toEqual(content);
        });
        it('rolls back an account when assigning a missing role fails', async () => {
            await request(app.getHttpServer())
                .post('/api/users')
                .set(auth())
                .send({
                    Email: 'person@example.com',
                    FirstName: 'Person',
                    LastName: 'User',
                    Password: password,
                    RoleId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
                })
                .expect(422);
            expect(
                await prisma.user.count({
                    where: { Email: 'person@example.com' },
                }),
            ).toBe(0);
        });
        it('reuses an outer transaction and leaves no committed account after its rollback', async () => {
            const service = app.get(UsersService);
            await expect(
                prisma.$transaction(async (tx) => {
                    await service.createUser(
                        {
                            actor: adminId,
                            data: {
                                Email: 'rollback@example.com',
                                FirstName: 'Rollback',
                                LastName: 'User',
                                Password: password,
                            },
                        },
                        tx,
                    );
                    expect(
                        await tx.user.count({
                            where: { Email: 'rollback@example.com' },
                        }),
                    ).toBe(1);
                    throw new Error('cancel outer operation');
                }),
            ).rejects.toThrow('cancel outer operation');
            expect(
                await prisma.user.count({
                    where: { Email: 'rollback@example.com' },
                }),
            ).toBe(0);
        });
        it('paginates roles and the permission catalog', async () => {
            for (let i = 0; i < 3; i++)
                await request(app.getHttpServer())
                    .post('/api/permissions')
                    .set(auth())
                    .send({
                        Target: 'ROLE',
                        Role: { Name: `Role ${i}` },
                        Permissions: ['users.read'],
                    })
                    .expect(200);
            const first = await request(app.getHttpServer())
                .get('/api/permissions/roles?pageSize=2')
                .set(auth())
                .expect(200);
            expect(first.body).toMatchObject({
                total: 3,
                hasMore: true,
                nextPage: 2,
            });
            const last = await request(app.getHttpServer())
                .get('/api/permissions/roles?pageSize=2&page=2')
                .set(auth())
                .expect(200);
            expect(last.body.items).toHaveLength(1);
            expect(last.body.hasMore).toBe(false);
            const catalog = await request(app.getHttpServer())
                .get('/api/permissions/available?pageSize=3')
                .set(auth())
                .expect(200);
            expect(catalog.body).toMatchObject({
                total: 9,
                hasMore: true,
                nextPage: 2,
            });
        });
        it('correlates activity, protects diagnostics, and keeps public probes minimal', async () => {
            await request(app.getHttpServer())
                .get('/api/health/live')
                .expect(200, { status: 'ok' });
            await request(app.getHttpServer())
                .get('/api/health/ready')
                .expect(200, { status: 'ok' });
            await request(app.getHttpServer())
                .get('/api/monitoring/metrics')
                .expect(401);
            const created = await request(app.getHttpServer())
                .post('/api/users')
                .set(auth())
                .send({
                    Email: 'audited@example.com',
                    FirstName: 'Audited',
                    LastName: 'User',
                })
                .expect(201);
            const row = await prisma.activityLog.findFirstOrThrow({
                where: { action: 'user.created', entityId: created.body.Id },
            });
            expect(row.actorId).toBe(adminId);
            expect(row.requestId).toBe(created.headers['x-request-id']);
            expect(JSON.stringify(row)).not.toContain('PasswordHash');
            const history = await request(app.getHttpServer())
                .get('/api/activity?action=user.created&pageSize=1')
                .set(auth())
                .expect(200);
            expect(history.body).toMatchObject({ total: 1, pageSize: 1 });
            expect(history.body.items[0].id).toBe(row.id);
            const metrics = await request(app.getHttpServer())
                .get('/api/monitoring/metrics')
                .set(auth())
                .expect(200);
            expect(metrics.text).toContain('http_requests_total');
            expect(metrics.text).not.toContain(created.body.Id);
            await prisma.user.delete({ where: { Id: adminId } });
            expect(
                (
                    await prisma.activityLog.findUniqueOrThrow({
                        where: { id: row.id },
                    })
                ).actorId,
            ).toBe(adminId);
        });
        it('rolls business changes back when audit insertion fails', async () => {
            await prisma.$executeRawUnsafe(
                `ALTER TABLE "ActivityLog" ADD CONSTRAINT test_reject_activity CHECK (action <> 'user.created')`,
            );
            try {
                await request(app.getHttpServer())
                    .post('/api/users')
                    .set(auth())
                    .send({
                        Email: 'rollback@example.com',
                        FirstName: 'Rollback',
                        LastName: 'User',
                    })
                    .expect(500);
                expect(
                    await prisma.user.findUnique({
                        where: { Email: 'rollback@example.com' },
                    }),
                ).toBeNull();
            } finally {
                await prisma.$executeRawUnsafe(
                    `ALTER TABLE "ActivityLog" DROP CONSTRAINT test_reject_activity`,
                );
            }
        });
        it('denies history and detailed metrics to non-admin users regardless of filters', async () => {
            const created = await request(app.getHttpServer())
                .post('/api/users')
                .set(auth())
                .send({
                    Email: 'reader@example.com',
                    Password: password,
                    FirstName: 'Reader',
                    LastName: 'User',
                })
                .expect(201);
            await prisma.userCredentials.update({
                where: { UserId: created.body.Id },
                data: { ResetPassword: false },
            });
            const login = await request(app.getHttpServer())
                .post('/api/auth/login')
                .set('Origin', origin)
                .send({ username: 'reader@example.com', password })
                .expect(200);
            await request(app.getHttpServer())
                .get('/api/activity?actor=' + created.body.Id)
                .set('Authorization', 'Bearer ' + login.body.token)
                .expect(403);
            await request(app.getHttpServer())
                .get('/api/monitoring/metrics')
                .set('Authorization', 'Bearer ' + login.body.token)
                .expect(403);
        });
    },
);
