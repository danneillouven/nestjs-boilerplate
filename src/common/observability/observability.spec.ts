import {
    runWithContext,
    currentContext,
    setActor,
    safeError,
    redactLogValue,
} from './operation-context';
import { checkReadiness, HttpMetrics } from './http-metrics';
import { recordActivity } from '../../activity/activity-audit';
import { parseActivityQuery } from '../../activity/activity-query';
import type { Prisma } from '@prisma/client';

describe('operation context and safe diagnostics', () => {
    it('isolates overlapping requests and propagates a verified actor', async () => {
        const results = await Promise.all(
            ['one', 'two'].map((requestId) =>
                runWithContext({ requestId }, async () => {
                    setActor(requestId + '-actor');
                    await new Promise((resolve) =>
                        setTimeout(resolve, requestId === 'one' ? 5 : 1),
                    );
                    return currentContext();
                }),
            ),
        );
        expect(results).toEqual([
            { requestId: 'one', actorId: 'one-actor' },
            { requestId: 'two', actorId: 'two-actor' },
        ]);
        expect(currentContext().actorId).toBeUndefined();
    });
    it('keeps stack locations and removes messages, causes, and vendor secrets', () => {
        const error = Object.assign(
            new Error('postgres://secret:password@database/?token=private'),
            { password: 'secret', cause: new Error('private cause') },
        );
        const result = JSON.stringify(safeError(error));
        expect(result).not.toMatch(/secret|password|private|postgres:/);
        expect(result).toContain('at ');
    });
    it('distinguishes disabled dependencies from failures without exposing errors', async () => {
        expect(
            await checkReadiness({ database: async () => 1, cache: undefined }),
        ).toEqual({
            ready: true,
            dependencies: { database: 'up', cache: 'disabled' },
        });
        const health = await checkReadiness({
            database: async () => {
                throw new Error('secret connection');
            },
        });
        expect(health).toEqual({
            ready: false,
            dependencies: { database: 'down' },
        });
    });
    it('exports counters and cumulative duration buckets with bounded methods', () => {
        const metrics = new HttpMetrics();
        try {
            metrics.record('GET', '/users/:id', 200, 0.02);
            metrics.record('GET', '/users/:id', 500, 0.2);
            metrics.record('UNTRUSTED-METHOD', '/unmatched', 404, 0.1);
            const output = metrics.render();
            expect(output).toContain('route="/users/:id"');
            expect(output).toContain('le="+Inf"');
            expect(output).toContain('status="500"');
            expect(output).toContain('method="OTHER"');
            expect(output).not.toContain('UNTRUSTED');
            expect(output).toContain('process_resident_memory_bytes');
        } finally {
            metrics.close();
        }
    });
});
describe('append-only audit contract', () => {
    it('writes with the supplied transaction, preserves actor IDs, and allowlists changes', async () => {
        const entries: unknown[] = [];
        const tx = {
            activityLog: {
                create: async (input: unknown) => {
                    entries.push(input);
                },
            },
        } as unknown as Prisma.TransactionClient;
        await runWithContext(
            { requestId: 'request', actorId: 'deleted-user' },
            () =>
                recordActivity(tx, {
                    action: 'user.updated',
                    entity: 'User',
                    entityId: 'target',
                    changes: {
                        fields: ['email', 'password', 'PasswordHash', 'token'],
                    },
                }),
        );
        expect(entries).toEqual([
            {
                data: {
                    actorId: 'deleted-user',
                    actorKind: 'user',
                    action: 'user.updated',
                    entity: 'User',
                    entityId: 'target',
                    requestId: 'request',
                    outcome: 'success',
                    changes: { fields: ['email'] },
                },
            },
        ]);
    });
    it('propagates audit failures so the transaction owner can roll back', async () => {
        const tx = {
            activityLog: {
                create: async () => {
                    throw new Error('database failed');
                },
            },
        } as unknown as Prisma.TransactionClient;
        await expect(
            recordActivity(tx, { action: 'user.created', entity: 'User' }),
        ).rejects.toThrow('Activity persistence failed');
    });
    it('does not attribute unauthenticated security rejections to a claimed user', async () => {
        let data: any;
        const tx = {
            activityLog: {
                create: async (input: any) => {
                    data = input.data;
                },
            },
        } as unknown as Prisma.TransactionClient;
        await runWithContext({ requestId: 'request' }, () =>
            recordActivity(tx, {
                action: 'security.rejected',
                entity: 'HttpRequest',
                outcome: 'rejected',
            }),
        );
        expect(data.actorId).toBeNull();
        expect(data.actorKind).toBe('anonymous');
        expect(data.outcome).toBe('rejected');
    });
});
describe('activity filters', () => {
    it('bounds pagination and parses dates without changing authorization', () => {
        expect(parseActivityQuery({})).toEqual({ page: 1, pageSize: 25 });
        expect(
            parseActivityQuery({
                actor: 'someone',
                pageSize: '100',
                from: '2026-01-01T00:00:00Z',
            }).from,
        ).toEqual(new Date('2026-01-01T00:00:00Z'));
        for (const raw of [
            { page: '0' },
            { pageSize: '101' },
            { page: ['1'] },
            { from: 'yesterday' },
            { from: '2026-01-02T00:00:00Z', to: '2026-01-01T00:00:00Z' },
            { tenant: 'someone' },
        ])
            expect(() => parseActivityQuery(raw)).toThrow();
    });
});

describe('defensive structured serialization', () => {
    it('redacts nested secrets and unrestricted payloads at any depth', () => {
        const result = JSON.stringify(
            redactLogValue({
                nested: {
                    deeper: {
                        PasswordHash: 'private-value',
                        api_key: 'private-value',
                        refreshToken: 'private-value',
                        body: { other: 'private-value' },
                    },
                },
            }),
        );
        expect(result).not.toContain('private-value');
        expect(result).toContain('[REDACTED]');
    });
    it('bounds readiness latency for a hanging dependency', async () => {
        const health = await checkReadiness({
            database: () => new Promise(() => {}),
        });
        expect(health).toEqual({
            ready: false,
            dependencies: { database: 'down' },
        });
    });
});
