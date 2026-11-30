import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { PermissionsService } from '../permissions/permissions.service';
import { ActivityService } from './activity.service';

describe('activity history access and transaction ownership', () => {
    it('denies non-admin queries before reading history, including actor-filtered queries', async () => {
        const tx = {
            activityLog: { findMany: jest.fn(), count: jest.fn() },
        } as unknown as Prisma.TransactionClient;
        const root = { $transaction: jest.fn() } as unknown as PrismaService;
        const permissions = {
            context: jest.fn().mockResolvedValue({ isAdmin: false }),
        } as unknown as PermissionsService;
        const service = new ActivityService(root, permissions);
        await expect(
            service.list(
                'member',
                { page: 1, pageSize: 25, actor: 'member' },
                tx,
            ),
        ).rejects.toThrow();
        expect(tx.activityLog.findMany).not.toHaveBeenCalled();
        expect(tx.activityLog.count).not.toHaveBeenCalled();
        expect(root.$transaction).not.toHaveBeenCalled();
    });
    it('reuses the supplied transaction for authorization and history queries', async () => {
        const tx = {
            activityLog: {
                findMany: jest.fn().mockResolvedValue([{ id: 'entry' }]),
                count: jest.fn().mockResolvedValue(1),
            },
        } as unknown as Prisma.TransactionClient;
        const root = { $transaction: jest.fn() } as unknown as PrismaService;
        const permissions = {
            context: jest.fn().mockResolvedValue({ isAdmin: true }),
        } as unknown as PermissionsService;
        const service = new ActivityService(root, permissions);
        expect(
            await service.list('admin', { page: 1, pageSize: 25 }, tx),
        ).toMatchObject({ total: 1, items: [{ id: 'entry' }] });
        expect(permissions.context).toHaveBeenCalledWith('admin', tx);
        expect(root.$transaction).not.toHaveBeenCalled();
    });
});
