import { ValidationPipe, ArgumentMetadata } from '@nestjs/common';
import type { ValidationError } from 'class-validator';
import { problem } from '../filters/api-exception.filter';
class ContractValidationPipe extends ValidationPipe {
    async transform(value: unknown, metadata: ArgumentMetadata) {
        if (metadata.metatype && value instanceof metadata.metatype)
            return value;
        if (metadata.type === 'body' && Array.isArray(value))
            throw problem('validation_failed', {
                detail: 'One or more fields are invalid.',
                violations: [
                    {
                        field: '',
                        code: 'invalid_value',
                        message: 'Invalid value',
                    },
                ],
            });
        return super.transform(value, metadata);
    }
}
export function validationPipe() {
    return new ContractValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        exceptionFactory: (errors: ValidationError[]) => {
            const hasUnknown = (rows: ValidationError[]): boolean =>
                rows.some(
                    (row) =>
                        row.constraints?.whitelistValidation ||
                        (!row.constraints && hasUnknown(row.children ?? [])),
                );
            const unknown = hasUnknown(errors);
            const flatten = (rows: ValidationError[], prefix = ''): string[] =>
                rows.flatMap((row) => {
                    const field = `${prefix}${row.property}`;
                    if (row.constraints)
                        return !unknown || row.constraints.whitelistValidation
                            ? [field]
                            : [];
                    return flatten(row.children ?? [], field + '.');
                });
            return problem(unknown ? 'invalid_request' : 'validation_failed', {
                detail: unknown
                    ? 'The request contains unsupported fields.'
                    : 'One or more fields are invalid.',
                violations: flatten(errors)
                    .sort()
                    .map((field) => ({
                        field,
                        code: unknown ? 'unsupported_field' : 'invalid_value',
                        message: unknown
                            ? 'Unsupported field'
                            : 'Invalid value',
                    })),
            });
        },
    });
}
