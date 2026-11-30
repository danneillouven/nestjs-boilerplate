import type { Prisma } from '@prisma/client';
import {
    currentContext,
    setActor,
    operationContext,
} from '../common/observability/operation-context';

export type ActivityEvent = {
    actorId?: string;
    action: string;
    entity: string;
    entityId?: string;
    outcome?: 'success' | 'rejected' | 'failure';
    changes?: {
        fields?: string[];
        permissions?: string[];
        roleIds?: string[];
        userIds?: string[];
        status?: string;
        mode?: string;
    };
};
const fields = new Set([
    'credentials',
    'firstName',
    'middleName',
    'lastName',
    'displayName',
    'email',
    'contactNumber',
    'avatarUrl',
    'role',
    'status',
    'roleId',
    'permissions',
    'FirstName',
    'MiddleName',
    'LastName',
    'Email',
    'Username',
    'ContactNumber',
    'ProfilePicturePath',
    'SystemRole',
    'IsActive',
    'RoleId',
    'Permissions',
]);
export async function recordActivity(
    tx: Prisma.TransactionClient,
    event: ActivityEvent,
): Promise<void> {
    if (event.actorId) setActor(event.actorId);
    const context = currentContext();
    const actorId = event.actorId ?? context.actorId;
    const change = event.changes;
    try {
        await tx.activityLog.create({
            data: {
                actorId: actorId ?? null,
                actorKind: actorId
                    ? 'user'
                    : operationContext.getStore()
                      ? 'anonymous'
                      : 'system',
                action: event.action,
                entity: event.entity,
                entityId: event.entityId ?? null,
                requestId: context.requestId,
                outcome: event.outcome ?? 'success',
                changes: {
                    ...(change?.fields
                        ? {
                              fields: change.fields.filter((key) =>
                                  fields.has(key),
                              ),
                          }
                        : {}),
                    ...(change?.permissions
                        ? { permissions: change.permissions }
                        : {}),
                    ...(change?.roleIds ? { roleIds: change.roleIds } : {}),
                    ...(change?.userIds ? { userIds: change.userIds } : {}),
                    ...(change?.status ? { status: change.status } : {}),
                    ...(change?.mode ? { mode: change.mode } : {}),
                },
            },
        });
    } catch (cause) {
        throw new Error('Activity persistence failed', { cause });
    }
}
