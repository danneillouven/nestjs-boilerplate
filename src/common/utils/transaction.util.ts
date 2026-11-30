import { Prisma, PrismaClient } from '@prisma/client';

type TransactionOptions = {
    maxWait?: number;
    timeout?: number;
    isolationLevel?: Prisma.TransactionIsolationLevel;
};

/** The caller of a supplied transaction owns its isolation, commit, and post-commit effects. */
export async function runInTransaction<T>(
    prisma: Pick<PrismaClient, '$transaction'>,
    tx: Prisma.TransactionClient | undefined,
    operation: (trx: Prisma.TransactionClient) => Promise<T>,
    options?: TransactionOptions,
): Promise<T> {
    if (tx) {
        return operation(tx);
    }
    return prisma.$transaction(operation, options);
}
