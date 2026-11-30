import type { RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { operationContext } from './operation-context';
import { HttpMetrics } from './http-metrics';
import { StructuredLogger } from './structured-logger';
export function httpObservability(
    logger: StructuredLogger,
    metrics: HttpMetrics,
): RequestHandler {
    return (request, response, next) => {
        const requestId = randomUUID();
        response.setHeader('x-trace-id', requestId);
        response.setHeader('x-request-id', requestId);
        const context: { requestId: string; actorId?: string } = { requestId };
        operationContext.run(context, () => {
            const start = performance.now();
            let completed = false;
            const complete = () => {
                if (completed) return;
                completed = true;
                const aborted = !response.writableFinished;
                const status = aborted ? 499 : response.statusCode;
                const route =
                    typeof request.route?.path === 'string'
                        ? request.route.path
                        : '/unmatched';
                const durationMs = performance.now() - start;
                metrics.record(
                    request.method,
                    route,
                    status,
                    durationMs / 1000,
                );
                logger.log({
                    event: 'http.completed',
                    requestId,
                    actorId: context.actorId,
                    method: request.method,
                    route,
                    status,
                    durationMs,
                    aborted,
                });
            };
            response.once('finish', complete);
            response.once('close', complete);
            next();
        });
    };
}
