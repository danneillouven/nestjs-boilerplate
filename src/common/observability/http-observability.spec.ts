import express from 'express';
import type { Request, Response } from 'express';
import type { ArgumentsHost } from '@nestjs/common';
import request from 'supertest';
import { EventEmitter } from 'node:events';
import { httpObservability } from './http-observability';
import { HttpMetrics } from './http-metrics';
import { StructuredLogger } from './structured-logger';
import { setActor } from './operation-context';
import { ApiExceptionFilter, problem } from '../filters/api-exception.filter';

describe('central Nest HTTP logging', () => {
    it('covers reads, early failures, missing routes and unexpected exceptions without leaking request data', async () => {
        const logs = jest
            .spyOn(StructuredLogger.prototype, 'log')
            .mockImplementation(() => {});
        const errors = jest
            .spyOn(StructuredLogger.prototype, 'error')
            .mockImplementation(() => {});
        const metrics = new HttpMetrics();
        const app = express();
        app.use(httpObservability(new StructuredLogger(), metrics));
        app.use(express.json());
        app.get('/users/:id', (_req, res) => {
            setActor('verified');
            res.json({ ok: true });
        });
        for (const code of [
            'invalid_credentials',
            'permission_denied',
            'rate_limited',
        ] as const)
            app.get('/' + code, () => {
                throw problem(code);
            });
        app.get('/failure', () => {
            throw new Error('secret password');
        });
        app.post('/body', (_req, res) => res.json({ ok: true }));
        app.use(() => {
            throw problem('not_found');
        });
        app.use(
            (
                error: unknown,
                req: Request,
                res: Response,
                _next: express.NextFunction,
            ) =>
                new ApiExceptionFilter().catch(error, {
                    switchToHttp: () => ({
                        getRequest: () => req,
                        getResponse: () => res,
                    }),
                } as ArgumentsHost),
        );
        try {
            const response = await request(app)
                .get('/users/secret-record?token=secret-query')
                .expect(200);
            expect(response.headers['x-request-id']).toBe(
                response.headers['x-trace-id'],
            );
            await request(app).get('/invalid_credentials').expect(401);
            await request(app).get('/permission_denied').expect(403);
            await request(app).get('/rate_limited').expect(429);
            await request(app).get('/secret-missing').expect(404);
            await request(app).get('/failure').expect(500);
            // This standalone Express harness leaves malformed-JSON mapping to Nest's parser in production.
            expect(logs).toHaveBeenCalledTimes(6);
            expect(logs.mock.calls[0]?.[0]).toMatchObject({
                route: '/users/:id',
                actorId: 'verified',
            });
            expect(errors).toHaveBeenCalledTimes(1);
            expect(JSON.stringify(logs.mock.calls)).not.toContain('secret');
            expect(JSON.stringify(errors.mock.calls)).not.toContain(
                'secret password',
            );
        } finally {
            logs.mockRestore();
            errors.mockRestore();
            metrics.close();
        }
    });
    it('records an aborted response once with status 499', () => {
        const logs = jest
            .spyOn(StructuredLogger.prototype, 'log')
            .mockImplementation(() => {});
        const metrics = new HttpMetrics();
        try {
            const response = Object.assign(new EventEmitter(), {
                setHeader: jest.fn(),
                writableFinished: false,
                statusCode: 200,
            });
            httpObservability(new StructuredLogger(), metrics)(
                { method: 'GET' } as Request,
                response as unknown as Response,
                () => {},
            );
            response.emit('close');
            response.emit('finish');
            expect(logs).toHaveBeenCalledTimes(1);
            expect(logs.mock.calls[0]?.[0]).toMatchObject({
                route: '/unmatched',
                status: 499,
                aborted: true,
            });
        } finally {
            logs.mockRestore();
            metrics.close();
        }
    });
});
