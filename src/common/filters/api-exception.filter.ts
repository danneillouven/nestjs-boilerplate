import { StructuredLogger } from '../observability/structured-logger';
import { safeError } from '../observability/operation-context';
import {
    ArgumentsHost,
    Catch,
    ExceptionFilter,
    HttpException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { translatePrismaError } from '../utils/prisma-error.util';
const errors = {
    invalid_api_key: [401, 'Invalid or missing API key'],
    invalid_credentials: [401, 'Invalid credentials'],
    invalid_access_token: [401, 'Invalid access token'],
    invalid_refresh_token: [401, 'Invalid refresh token'],
    account_disabled: [403, 'Account disabled'],
    email_not_verified: [403, 'Email not verified'],
    password_change_required: [403, 'Change your initial password'],
    current_password_invalid: [401, 'Current password is invalid'],
    password_unchanged: [422, 'Password unchanged'],
    verification_token_invalid: [422, 'Verification token invalid'],
    verification_token_expired: [422, 'Verification token expired'],
    reset_token_invalid: [422, 'Reset token invalid'],
    reset_token_expired: [422, 'Reset token expired'],
    permission_denied: [403, 'Permission denied'],
    admin_required: [403, 'Administrator access required'],
    permission_grant_denied: [
        403,
        'Cannot grant or manage privileges above your own',
    ],
    invalid_permission: [422, 'Unknown permission'],
    invalid_assignment: [422, 'Role assignment is invalid'],
    role_not_found: [404, 'Role not found'],
    role_conflict: [409, 'Role name already exists'],
    user_not_found: [404, 'User not found'],
    permission_user_not_found: [404, 'User not found'],
    email_conflict: [409, 'Email already exists'],
    archive_conflict: [
        409,
        'Account conflicts with an existing or archived account',
    ],
    self_modification_forbidden: [
        409,
        'This action cannot target your own account',
    ],
    last_admin: [409, 'The last active administrator must be preserved'],
    service_unavailable: [503, 'Service unavailable'],
    rate_limited: [429, 'Rate limited'],
    untrusted_origin: [403, 'Untrusted browser origin'],
    missing_file: [400, 'No file uploaded'],
    invalid_image: [400, 'Only image files are allowed'],
    payload_too_large: [413, 'Payload too large'],
    validation_failed: [422, 'Validation failed'],
    invalid_request: [400, 'Invalid request'],
    not_found: [404, 'Not found'],
    conflict: [409, 'Conflict'],
    gateway_timeout: [504, 'Gateway timeout'],
    internal_error: [500, 'Internal server error'],
} as const;
export type ProblemCode = keyof typeof errors;
export function problem(
    code: ProblemCode,
    extras: Record<string, unknown> = {},
) {
    const [status, title] = errors[code];
    return new HttpException({ status, code, title, ...extras }, status);
}
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
    private readonly logger = new StructuredLogger();
    async catch(error: unknown, host: ArgumentsHost) {
        const context = host.switchToHttp();
        const request = context.getRequest();
        const response = context.getResponse();
        const mapped = translatePrismaError(error);
        const exception = mapped ?? error;
        let status =
            exception instanceof HttpException ? exception.getStatus() : 500;
        let value =
            exception instanceof HttpException ? exception.getResponse() : {};
        let body: Record<string, unknown> =
            typeof value === 'object' ? (value as Record<string, unknown>) : {};
        if (!body.code) {
            const byStatus: Partial<Record<number, ProblemCode>> = {
                400: 'invalid_request',
                401: 'invalid_access_token',
                403: 'permission_denied',
                404: 'not_found',
                409: 'conflict',
                413: 'payload_too_large',
                422: 'validation_failed',
                429: 'rate_limited',
                503: 'service_unavailable',
                504: 'gateway_timeout',
            };
            const code = byStatus[status] ?? 'internal_error';
            body = {
                ...(problem(code).getResponse() as Record<string, unknown>),
                status,
            };
            if (
                mapped &&
                mapped !== error &&
                typeof (value as { message?: unknown })?.message === 'string'
            )
                body.detail = (value as { message: string }).message;
            if (status === 400)
                body.detail = 'The JSON request body is malformed.';
            if (
                status === 400 &&
                typeof (value as Record<string, unknown>)?.message ===
                    'string' &&
                /Unexpected field|Too many files|Too many fields|Too many parts/.test(
                    String((value as Record<string, unknown>).message),
                )
            ) {
                body = {
                    status: 400,
                    code: 'invalid_image',
                    title: 'Invalid image upload',
                };
            }
        }
        const trace = response.getHeader('x-trace-id') || randomUUID();
        if (status >= 500)
            this.logger.error({
                event: 'http.error',
                requestId: trace,
                error: safeError(error),
            });
        if (
            [401, 403, 429].includes(status) &&
            response.locals.recordRejection
        ) {
            try {
                await response.locals.recordRejection(status);
            } catch (auditError) {
                this.logger.error({
                    event: 'security.audit.failed',
                    requestId: trace,
                    error: safeError(auditError),
                });
            }
        }
        if (body.retryAfter)
            response.setHeader('Retry-After', String(body.retryAfter));
        const { retryAfter, ...safe } = body;
        const detail =
            body.detail ??
            (body.code === 'service_unavailable'
                ? 'A required dependency is temporarily unavailable.'
                : body.code === 'internal_error'
                  ? 'The request could not be completed.'
                  : body.code === 'not_found'
                    ? `No route matches ${request.method} ${request.path}.`
                    : undefined);
        response
            .status(status)
            .type('application/problem+json')
            .send({
                type: `urn:problem:${body.code}`,
                ...safe,
                trace_id: trace,
                instance: String(request.originalUrl ?? request.url).split(
                    '?',
                )[0],
                ...(detail ? { detail } : {}),
            });
    }
}
