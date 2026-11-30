import { PrismaService } from './prisma/prisma.service';
import { recordActivity } from './activity/activity-audit';
import {
    checkReadiness,
    HttpMetrics,
} from './common/observability/http-metrics';
import { httpObservability } from './common/observability/http-observability';
import { StructuredLogger } from './common/observability/structured-logger';
import { EmptyDto } from './common/dto/page-query.dto';
import {
    LoginDto,
    RegisterDto,
    EmailDto,
    TokenDto,
    ResetPasswordDto,
} from './auth/dto/auth.dto';
import { MobileLoginDto, MobileRefreshDto } from './auth/dto/mobile-auth.dto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import express from 'express';
import { createHash } from 'node:crypto';
import { RedisService } from './core/redis.service';
import { validationPipe } from './common/utils/validation';
import {
    ApiExceptionFilter,
    problem,
} from './common/filters/api-exception.filter';
import type { Request, Response, NextFunction } from 'express';
export function configureApplication(app: INestApplication) {
    const config = app.get(ConfigService);
    StructuredLogger.configure(config.get<string>('LOG_LEVEL') ?? 'log');
    const origins = config
        .getOrThrow<string>('CORS_ORIGINS')
        .split(',')
        .map((value) => value.trim());
    const redis = app.get(RedisService);
    const validator = validationPipe();
    const bodies: Record<string, new () => object> = {
        '/login': LoginDto,
        '/mobile/login': MobileLoginDto,
        '/refresh': EmptyDto,
        '/mobile/refresh': MobileRefreshDto,
        '/register': RegisterDto,
        '/verify-email': TokenDto,
        '/verification-email': EmailDto,
        '/password/forgot': EmailDto,
        '/password/reset': ResetPasswordDto,
    };
    app.getHttpAdapter().getInstance().disable('x-powered-by');
    app.use(
        httpObservability(
            new StructuredLogger(config.get<string>('LOG_LEVEL')),
            app.get(HttpMetrics),
        ),
    );
    app.use((_req: Request, res: Response, next: NextFunction) => {
        res.setHeader('Cache-Control', 'no-store');
        res.locals.recordRejection = (status: number) =>
            recordActivity(app.get(PrismaService), {
                action: 'security.rejected',
                entity: 'HttpRequest',
                outcome: 'rejected',
                changes: { status: String(status) },
            });
        next();
    });
    app.use(helmet());
    app.enableCors({
        credentials: true,
        origin: origins,
        exposedHeaders: ['x-trace-id', 'x-request-id'],
    });
    // Register public probes before API guards, parsers, and rate limits.
    const probes = app.getHttpAdapter().getInstance();
    probes.get('/api/health/live', (_req: Request, res: Response) =>
        res.json({ status: 'ok' }),
    );
    probes.get('/api/health/ready', async (_req: Request, res: Response) => {
        const health = await checkReadiness({
            database: () => app.get(PrismaService).$queryRaw`SELECT 1`,
            redis: () => redis.client.ping(),
        });
        res.status(health.ready ? 200 : 503).json({
            status: health.ready ? 'ok' : 'unavailable',
        });
    });
    app.use(cookieParser());
    app.use(express.json({ limit: '16kb', strict: true }));
    app.use(
        '/api/auth',
        async (req: Request, res: Response, next: NextFunction) => {
            res.setHeader('Cache-Control', 'no-store');
            try {
                const route = req.path.replace(/\/+$/, '').toLowerCase();
                await validator.transform(req.query, {
                    type: 'query',
                    metatype: EmptyDto,
                });
                const body = async () => {
                    const dto = bodies[route];
                    if (dto)
                        req.body = await validator.transform(req.body ?? {}, {
                            type: 'body',
                            metatype: dto,
                        });
                };
                if (
                    ['/login', '/refresh', '/logout'].includes(route) &&
                    !origins.includes(req.get('origin') ?? '')
                )
                    throw problem('untrusted_origin');
                const limit = async (
                    scope: string,
                    identifier: string,
                    count: number,
                    seconds: number,
                ) => {
                    const digest = createHash('sha256')
                        .update(scope)
                        .update('\0')
                        .update(identifier)
                        .digest('hex');
                    await redis.limit(
                        `auth-rate:${scope}:${digest}`,
                        count,
                        seconds,
                    );
                };
                const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
                if (['/login', '/mobile/login'].includes(route)) {
                    await limit('password-login:ip', ip, 30, 900);
                    await body();
                    const identifier = String(
                        req.body?.username ?? req.body?.Username ?? 'unknown',
                    );
                    const name =
                        route === '/mobile/login'
                            ? identifier.toLowerCase()
                            : identifier;
                    await limit('password-login-burst:account', name, 5, 60);
                    await limit('password-login:account', name, 10, 900);
                    await limit(
                        'password-login-sustained:account',
                        name,
                        20,
                        3600,
                    );
                } else if (['/refresh', '/mobile/refresh'].includes(route)) {
                    await limit('refresh:ip', ip, 60, 900);
                    await body();
                    if (
                        route === '/refresh' &&
                        (typeof req.cookies?.refreshToken !== 'string' ||
                            req.cookies.refreshToken.length < 1 ||
                            req.cookies.refreshToken.length > 512)
                    )
                        throw problem('invalid_refresh_token');
                    if (route === '/refresh')
                        await limit(
                            'refresh:account',
                            req.cookies?.refreshToken ?? 'unknown',
                            10,
                            900,
                        );
                } else {
                    const options: Record<
                        string,
                        [string, number, number, string, number]
                    > = {
                        '/register': ['register', 10, 3600, 'email', 5],
                        '/verify-email': [
                            'verify-email',
                            20,
                            3600,
                            'token',
                            10,
                        ],
                        '/verification-email': [
                            'verification',
                            10,
                            3600,
                            'email',
                            5,
                        ],
                        '/password/forgot': [
                            'password-forgot',
                            10,
                            3600,
                            'email',
                            5,
                        ],
                        '/password/reset': [
                            'password-reset',
                            20,
                            3600,
                            'token',
                            5,
                        ],
                    };
                    const rule = options[route];
                    if (rule) {
                        await limit(rule[0] + ':ip', ip, rule[1], rule[2]);
                        await body();
                        await limit(
                            rule[0] + ':account',
                            String(
                                req.body?.[rule[3]] ?? 'unknown',
                            ).toLowerCase(),
                            rule[4],
                            rule[2],
                        );
                    }
                }
                next();
            } catch (error) {
                await new ApiExceptionFilter().catch(error, {
                    switchToHttp: () => ({
                        getRequest: () => req,
                        getResponse: () => res,
                    }),
                } as never);
            }
        },
    );
    app.use(
        ['/api/users', '/api/permissions', '/api/profiles'],
        (_req: Request, res: Response, next: NextFunction) => {
            res.setHeader('Cache-Control', 'no-store');
            next();
        },
    );
    app.useGlobalPipes(validator);
    app.setGlobalPrefix('api');
}
