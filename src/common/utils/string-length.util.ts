import { registerDecorator, ValidationOptions } from 'class-validator';
function lengthRule(
    limit: number,
    minimum: boolean,
    options?: ValidationOptions,
): PropertyDecorator {
    return (target, property) =>
        registerDecorator({
            name: minimum ? 'minLength' : 'maxLength',
            target: target.constructor,
            propertyName: String(property),
            constraints: [limit],
            options,
            validator: {
                validate(value: unknown) {
                    return (
                        typeof value === 'string' &&
                        (minimum
                            ? value.length >= limit
                            : value.length <= limit)
                    );
                },
            },
        });
}
export const MinLength = (limit: number, options?: ValidationOptions) =>
    lengthRule(limit, true, options);
export const MaxLength = (limit: number, options?: ValidationOptions) =>
    lengthRule(limit, false, options);
