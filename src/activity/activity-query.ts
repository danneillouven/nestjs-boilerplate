export type ActivityQuery = {
    page: number;
    pageSize: number;
    actor?: string;
    action?: string;
    entity?: string;
    from?: Date;
    to?: Date;
};
export function parseActivityQuery(
    input: Record<string, unknown>,
): ActivityQuery {
    if (
        Object.keys(input).some(
            (key) =>
                ![
                    'page',
                    'pageSize',
                    'actor',
                    'action',
                    'entity',
                    'from',
                    'to',
                ].includes(key),
        )
    )
        throw new Error('Invalid activity filter');
    const integer = (key: string, fallback: number, max: number) => {
        const raw = input[key];
        if (raw === undefined) return fallback;
        if (typeof raw !== 'string' || !/^[1-9][0-9]*$/.test(raw))
            throw new Error('Invalid pagination');
        const value = Number(raw);
        if (!Number.isSafeInteger(value) || value > max)
            throw new Error('Invalid pagination');
        return value;
    };
    const text = (key: string) => {
        const value = input[key];
        if (value === undefined) return undefined;
        if (typeof value !== 'string' || value.length < 1 || value.length > 128)
            throw new Error('Invalid activity filter');
        return value;
    };
    const date = (key: string) => {
        const value = text(key);
        if (value === undefined) return undefined;
        if (
            !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(
                value,
            ) ||
            !Number.isFinite(Date.parse(value))
        )
            throw new Error('Invalid date range');
        const parsed = new Date(value);
        if (parsed.toISOString().slice(0, 19) !== value.slice(0, 19))
            throw new Error('Invalid date range');
        return parsed;
    };
    const from = date('from'),
        to = date('to');
    if (from && to && from > to) throw new Error('Invalid date range');
    const actor = text('actor'),
        action = text('action'),
        entity = text('entity');
    return {
        page: integer('page', 1, 100000),
        pageSize: integer('pageSize', 25, 100),
        ...(actor ? { actor } : {}),
        ...(action ? { action } : {}),
        ...(entity ? { entity } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
    };
}
