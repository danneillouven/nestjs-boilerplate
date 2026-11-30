const httpUrl = (value: unknown) => {
    try {
        return (
            typeof value === 'string' &&
            ['http:', 'https:'].includes(new URL(value).protocol)
        );
    } catch {
        return false;
    }
};
export function validateEnvironment(env: Record<string, unknown>) {
    const value: Record<string, unknown> = {
        LOG_LEVEL: 'log',
        NODE_ENV: 'development',
        HOST: '127.0.0.1',
        PORT: 3001,
        ACCESS_TOKEN_TTL_SECONDS: 900,
        REFRESH_TOKEN_TTL_DAYS: 7,
        MINIO_REGION: 'us-east-1',
        SMTP_SECURE: 'false',
        ...env,
    };
    const required = [
        'DATABASE_URL',
        'REDIS_URL',
        'JWT_SECRET',
        'CORS_ORIGINS',
        'SMTP_HOST',
        'SMTP_PORT',
        'SMTP_FROM',
        'AUTH_VERIFY_EMAIL_URL',
        'AUTH_RESET_PASSWORD_URL',
        'MINIO_ENDPOINT',
        'MINIO_ACCESS_KEY',
        'MINIO_SECRET_KEY',
        'MINIO_PROFILE_PICTURE_BUCKET',
    ];
    const invalid = required.filter(
        (key) => typeof value[key] !== 'string' || !String(value[key]).trim(),
    );
    if (String(value.JWT_SECRET ?? '').length < 32) invalid.push('JWT_SECRET');
    if (!/^postgres(ql)?:\/\//.test(String(value.DATABASE_URL)))
        invalid.push('DATABASE_URL');
    if (!/^rediss?:\/\//.test(String(value.REDIS_URL)))
        invalid.push('REDIS_URL');
    for (const key of [
        'MINIO_ENDPOINT',
        'MINIO_PUBLIC_ENDPOINT',
        'AUTH_VERIFY_EMAIL_URL',
        'AUTH_RESET_PASSWORD_URL',
    ])
        if (value[key] !== undefined && !httpUrl(value[key])) invalid.push(key);
    const origins = String(value.CORS_ORIGINS ?? '')
        .split(',')
        .map((origin) => origin.trim());
    if (
        origins.some(
            (origin) => !httpUrl(origin) || new URL(origin).origin !== origin,
        )
    )
        invalid.push('CORS_ORIGINS');
    for (const [key, min, max] of [
        ['PORT', 1, 65535],
        ['SMTP_PORT', 1, 65535],
        ['ACCESS_TOKEN_TTL_SECONDS', 60, 3600],
        ['REFRESH_TOKEN_TTL_DAYS', 1, 90],
    ] as const) {
        const number = Number(value[key]);
        if (!Number.isInteger(number) || number < min || number > max)
            invalid.push(key);
    }
    if (!['development', 'production', 'test'].includes(String(value.NODE_ENV)))
        invalid.push('NODE_ENV');
    if (!['true', 'false'].includes(String(value.SMTP_SECURE)))
        invalid.push('SMTP_SECURE');
    if (Boolean(value.SMTP_USER) !== Boolean(value.SMTP_PASSWORD))
        invalid.push('SMTP_USER');
    if (
        !['debug', 'log', 'warn', 'error', 'fatal', 'silent'].includes(
            String(value.LOG_LEVEL),
        )
    )
        invalid.push('LOG_LEVEL');
    if (invalid.length)
        throw new Error(
            `Invalid runtime configuration: ${[...new Set(invalid)].join(', ')}`,
        );
    return {
        ...value,
        API_KEY:
            typeof value.API_KEY === 'string'
                ? value.API_KEY.trim()
                : undefined,
    };
}
