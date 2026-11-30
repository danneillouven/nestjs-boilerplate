import { runInTransaction } from './transaction.util';
import type { Prisma, PrismaClient } from '@prisma/client';
describe('transaction ownership', () => {
    it('reuses a supplied transaction without opening an independent transaction', async () => {
        const supplied = { user: {} } as unknown as Prisma.TransactionClient;
        const root = { $transaction: jest.fn() } as unknown as PrismaClient;
        const operation = jest.fn(async (tx) => {
            expect(tx).toBe(supplied);
            return 42;
        });
        expect(await runInTransaction(root, supplied, operation)).toBe(42);
        expect(root.$transaction).not.toHaveBeenCalled();
    });
    it('propagates a later failure to the owner so dependent writes roll back', async () => {
        const transaction = {} as Prisma.TransactionClient;
        const failure = new Error('later write failed');
        const root = {
            $transaction: jest.fn(async (operation) => operation(transaction)),
        } as unknown as PrismaClient;
        await expect(
            runInTransaction(root, undefined, async () => {
                throw failure;
            }),
        ).rejects.toBe(failure);
    });
});
