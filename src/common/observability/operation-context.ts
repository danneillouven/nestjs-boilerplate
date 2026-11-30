import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export type OperationContext = { requestId: string; actorId?: string };
export const operationContext = new AsyncLocalStorage<OperationContext>();
export function setActor(actorId: string): void {
    const context = operationContext.getStore();
    if (context) context.actorId = actorId;
}
// Use only verified actor IDs. Jobs must explicitly carry this envelope across queues.
export function runWithContext<T>(
    context: OperationContext,
    operation: () => T,
): T {
    return operationContext.run({ ...context }, operation);
}
export function currentContext(): OperationContext {
    return operationContext.getStore() ?? { requestId: randomUUID() };
}

// Retain source locations while excluding messages, causes, SQL, and vendor metadata.
export function safeError(error: unknown) {
    return {
        type:
            error instanceof Error &&
            /^[A-Za-z][A-Za-z0-9]{0,79}$/.test(error.name)
                ? error.name
                : 'Error',
        stack:
            error instanceof Error
                ? error.stack
                      ?.split('\n')
                      .filter(
                          (line) =>
                              /^\s+at /.test(line) &&
                              /(?:\([^()]+:\d+:\d+\)|at [^ ]+:\d+:\d+)$/.test(
                                  line,
                              ),
                      )
                      .slice(0, 30)
                      .join('\n')
                : undefined,
    };
}

const sensitiveKey =
    /password|token|cookie|authorization|api.?key|secret|database.?url|^body$|^headers$|^query$/i;
export function redactLogValue(value: unknown, depth = 0): unknown {
    if (depth > 12) return '[REDACTED]';
    if (value instanceof Error) return safeError(value);
    if (Array.isArray(value))
        return value.map((item) => redactLogValue(item, depth + 1));
    if (value && typeof value === 'object')
        return Object.fromEntries(
            Object.entries(value).map(([key, entry]) => [
                key,
                sensitiveKey.test(key)
                    ? '[REDACTED]'
                    : redactLogValue(entry, depth + 1),
            ]),
        );
    return value;
}
