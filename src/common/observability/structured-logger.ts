import type { LoggerService } from '@nestjs/common';
import { currentContext, safeError, redactLogValue } from './operation-context';
const ranks: Record<string, number> = {
    debug: 10,
    log: 20,
    warn: 30,
    error: 40,
    fatal: 50,
    silent: 100,
};
export class StructuredLogger implements LoggerService {
    private static configuredLevel = 'log';
    static configure(level: string) {
        StructuredLogger.configuredLevel = level;
    }
    constructor(private readonly level?: string) {}
    private write(level: string, message: unknown) {
        if (
            ranks[level] < ranks[this.level ?? StructuredLogger.configuredLevel]
        )
            return;
        // Nest framework messages are strings; exceptions are always serialized safely.
        const value =
            message instanceof Error
                ? { error: safeError(message) }
                : typeof message === 'object' && message !== null
                  ? message
                  : { message: String(message) };
        process.stdout.write(
            JSON.stringify({
                timestamp: new Date().toISOString(),
                level,
                ...currentContext(),
                ...(redactLogValue(value) as object),
            }) + '\n',
        );
    }
    log(message: unknown) {
        this.write('log', message);
    }
    error(message: unknown) {
        this.write('error', message);
    }
    warn(message: unknown) {
        this.write('warn', message);
    }
    debug(message: unknown) {
        this.write('debug', message);
    }
    verbose(message: unknown) {
        this.write('debug', message);
    }
    fatal(message: unknown) {
        this.write('fatal', message);
    }
}
