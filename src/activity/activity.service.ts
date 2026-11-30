import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService } from '../permissions/permissions.service';
import { problem } from '../common/filters/api-exception.filter';
import { runInTransaction } from '../common/utils/transaction.util';
import type { ActivityQuery } from './activity-query';

@Injectable()
export class ActivityService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly permissions: PermissionsService,
    ) {}
    async list(
        actorId: string,
        query: ActivityQuery,
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(
            this.prisma,
            tx,
            async (db) => {
                if (!(await this.permissions.context(actorId, db)).isAdmin)
                    throw problem('admin_required');
                const where: Prisma.ActivityLogWhereInput = {
                    ...(query.actor ? { actorId: query.actor } : {}),
                    ...(query.action ? { action: query.action } : {}),
                    ...(query.entity ? { entity: query.entity } : {}),
                    ...(query.from || query.to
                        ? {
                              createdAt: {
                                  ...(query.from ? { gte: query.from } : {}),
                                  ...(query.to ? { lte: query.to } : {}),
                              },
                          }
                        : {}),
                };
                const items = await db.activityLog.findMany({
                    where,
                    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                    skip: (query.page - 1) * query.pageSize,
                    take: query.pageSize,
                });
                const total = await db.activityLog.count({ where });
                return {
                    items,
                    total,
                    page: query.page,
                    pageSize: query.pageSize,
                };
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
        );
    }
}
