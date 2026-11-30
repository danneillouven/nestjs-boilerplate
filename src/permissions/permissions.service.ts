import { recordActivity } from '../activity/activity-audit';
import { ModulesContainer } from '@nestjs/core';
import { MetadataScanner } from '@nestjs/core/metadata-scanner';
import { RedisService } from '../core/redis.service';
import { PERMISSION_KEY } from '../auth/decorators/permission.decorator';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { runInTransaction } from '../common/utils/transaction.util';
import { problem } from '../common/filters/api-exception.filter';
import { permissionKeys } from '../common/permissions';
import { pageResult, PageQuery } from '../common/utils/pagination';
import { UpsertPermissionDto } from './dto/upsert-permission.dto';
import { PermissionQueryDto } from '../common/dto/page-query.dto';
import type { MembershipMode } from './dto/sync-role-users.dto';
const includeRole = {
    rolePermissions: { orderBy: { Permission: 'asc' as const } },
};
const includeUser = {
    userPermissions: { orderBy: { Permission: 'asc' as const } },
    userRoles: {
        include: { role: { include: includeRole } },
        orderBy: { role: { Name: 'asc' as const } },
    },
};
export type AccessContext = {
    isAdmin: boolean;
    permissions: string[];
    roles: { id: string; name: string; description: string | null }[];
};
export function roleRecord(role: {
    Id: string;
    Name: string;
    Description: string | null;
    CreatedAt: Date;
    UpdatedAt: Date;
}) {
    return {
        Id: role.Id,
        Name: role.Name,
        Description: role.Description,
        CreatedAt: role.CreatedAt,
        UpdatedAt: role.UpdatedAt,
    };
}
function summary(role: {
    Id: string;
    Name: string;
    Description: string | null;
}) {
    return { id: role.Id, name: role.Name, description: role.Description };
}
function membershipUser(row: {
    UserId: string;
    RoleId: string;
    user: {
        Id: string;
        Email: string;
        FirstName: string;
        MiddleName: string | null;
        LastName: string;
        IsActive: boolean;
    };
}) {
    const user = row.user;
    return {
        UserId: row.UserId,
        RoleId: row.RoleId,
        user: {
            Id: user.Id,
            Email: user.Email,
            FirstName: user.FirstName,
            MiddleName: user.MiddleName,
            LastName: user.LastName,
            IsActive: user.IsActive,
        },
    };
}
@Injectable()
export class PermissionsService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly modules: ModulesContainer,
        private readonly scanner: MetadataScanner,
    ) {}
    async context(
        userId: string,
        tx?: Prisma.TransactionClient,
    ): Promise<AccessContext> {
        const user = await (tx ?? this.prisma).user.findUnique({
            where: { Id: userId },
            include: includeUser,
        });
        if (!user || !user.IsActive || !user.EmailVerifiedAt)
            throw problem('permission_denied');
        const isAdmin = user.SystemRole === 'admin';
        const assigned = new Set([
            ...user.userPermissions.map((row) => row.Permission),
            ...user.userRoles.flatMap((row) =>
                row.role.rolePermissions.map((value) => value.Permission),
            ),
        ]);
        return {
            isAdmin,
            roles: user.userRoles.map((row) => summary(row.role)),
            permissions: permissionKeys
                .filter((key) => isAdmin || assigned.has(key))
                .sort(),
        };
    }
    async grants(
        userId: string,
        tx?: Prisma.TransactionClient,
    ): Promise<string[]> {
        const user = await (tx ?? this.prisma).user.findUnique({
            where: { Id: userId },
            include: includeUser,
        });
        if (!user) throw problem('permission_user_not_found');
        const assigned = new Set([
            ...user.userPermissions.map((row) => row.Permission),
            ...user.userRoles.flatMap((row) =>
                row.role.rolePermissions.map((value) => value.Permission),
            ),
        ]);
        return permissionKeys
            .filter((key) => user.SystemRole === 'admin' || assigned.has(key))
            .sort();
    }
    async assert(
        userId: string,
        permission: string,
        tx?: Prisma.TransactionClient,
    ) {
        const context = await this.context(userId, tx);
        if (!context.permissions.includes(permission))
            throw problem('permission_denied');
        return context;
    }
    allowGrants(context: AccessContext, permissions: string[]) {
        if (
            permissions.some(
                (key) =>
                    !permissionKeys.includes(
                        key as (typeof permissionKeys)[number],
                    ),
            )
        )
            throw problem('invalid_permission');
        if (
            !context.isAdmin &&
            permissions.some((key) => !context.permissions.includes(key))
        )
            throw problem('permission_grant_denied');
    }
    async protectUser(
        context: AccessContext,
        userId: string,
        tx?: Prisma.TransactionClient,
    ) {
        const user = await (tx ?? this.prisma).user.findUnique({
            where: { Id: userId },
        });
        if (!user) throw problem('permission_user_not_found');
        if (!context.isAdmin && user.SystemRole === 'admin')
            throw problem('permission_grant_denied');
        return user;
    }
    async getRoleById(id: string, tx?: Prisma.TransactionClient) {
        const role = await (tx ?? this.prisma).role.findUnique({
            where: { Id: id },
            include: includeRole,
        });
        return role ? summary(role) : null;
    }
    async requireRole(id: string, tx?: Prisma.TransactionClient) {
        const role = await (tx ?? this.prisma).role.findUnique({
            where: { Id: id },
            include: includeRole,
        });
        if (!role) throw problem('role_not_found');
        return role;
    }
    async listRoles(query: PageQuery, tx?: Prisma.TransactionClient) {
        const db = tx ?? this.prisma;
        const where: Prisma.RoleWhereInput = query.search
            ? {
                  OR: [
                      { Name: { contains: query.search, mode: 'insensitive' } },
                      {
                          Description: {
                              contains: query.search,
                              mode: 'insensitive',
                          },
                      },
                  ],
              }
            : {};
        const [rows, total] = await Promise.all([
            db.role.findMany({
                where,
                skip: (query.page - 1) * query.pageSize,
                take: query.pageSize,
                orderBy: [{ Name: query.sortOrder }, { Id: query.sortOrder }],
            }),
            db.role.count({ where }),
        ]);
        return pageResult(rows.map(summary), total, query);
    }
    async findAvailablePermissions(): Promise<string[]> {
        const cached = await this.redis.get(
            'nestjs-boilerplate:permissions:catalog:v1',
        );
        if (cached) return JSON.parse(cached) as string[];
        const found = new Set<string>();
        for (const module of this.modules.values())
            for (const controller of module.controllers.values()) {
                if (!controller.instance) continue;
                const prototype = Object.getPrototypeOf(controller.instance);
                for (const method of this.scanner.getAllMethodNames(
                    prototype,
                )) {
                    const metadata = Reflect.getMetadata(
                        PERMISSION_KEY,
                        prototype[method],
                    ) as { permission?: string } | undefined;
                    if (metadata?.permission) found.add(metadata.permission);
                }
            }
        const values = [...found].sort();
        await this.redis.set(
            'nestjs-boilerplate:permissions:catalog:v1',
            JSON.stringify(values),
            3600,
        );
        return values;
    }
    async listAvailablePermissions(query: PageQuery) {
        const items = (await this.findAvailablePermissions())
            .filter(
                (key) =>
                    !query.search || key.includes(query.search.toLowerCase()),
            )
            .sort();
        if (query.sortOrder === 'desc') items.reverse();
        return pageResult(
            items.slice(
                (query.page - 1) * query.pageSize,
                query.page * query.pageSize,
            ),
            items.length,
            query,
        );
    }
    async getRoleUsers(
        id: string,
        query: PageQuery,
        tx?: Prisma.TransactionClient,
    ) {
        await this.requireRole(id, tx);
        const db = tx ?? this.prisma;
        const where: Prisma.UserRoleBindingWhereInput = {
            RoleId: id,
            ...(query.search
                ? {
                      user: {
                          OR: [
                              {
                                  Email: {
                                      contains: query.search,
                                      mode: 'insensitive',
                                  },
                              },
                              {
                                  DisplayName: {
                                      contains: query.search,
                                      mode: 'insensitive',
                                  },
                              },
                          ],
                      },
                  }
                : {}),
        };
        const [items, total] = await Promise.all([
            db.userRoleBinding.findMany({
                where,
                include: { user: true },
                skip: (query.page - 1) * query.pageSize,
                take: query.pageSize,
                orderBy: [
                    { user: { FirstName: query.sortOrder } },
                    { user: { LastName: query.sortOrder } },
                    { UserId: query.sortOrder },
                ],
            }),
            db.userRoleBinding.count({ where }),
        ]);
        return pageResult(items.map(membershipUser), total, query);
    }
    async getUserRoles(
        id: string,
        query: PageQuery,
        tx?: Prisma.TransactionClient,
    ) {
        const db = tx ?? this.prisma;
        if (!(await db.user.findUnique({ where: { Id: id } })))
            throw problem('permission_user_not_found');
        const where: Prisma.UserRoleBindingWhereInput = {
            UserId: id,
            ...(query.search
                ? {
                      role: {
                          OR: [
                              {
                                  Name: {
                                      contains: query.search,
                                      mode: 'insensitive',
                                  },
                              },
                              {
                                  Description: {
                                      contains: query.search,
                                      mode: 'insensitive',
                                  },
                              },
                          ],
                      },
                  }
                : {}),
        };
        const [items, total] = await Promise.all([
            db.userRoleBinding.findMany({
                where,
                include: { role: true },
                skip: (query.page - 1) * query.pageSize,
                take: query.pageSize,
                orderBy: [
                    { role: { Name: query.sortOrder } },
                    { RoleId: query.sortOrder },
                ],
            }),
            db.userRoleBinding.count({ where }),
        ]);
        return pageResult(
            items.map((row) => ({
                UserId: row.UserId,
                RoleId: row.RoleId,
                role: roleRecord(row.role),
            })),
            total,
            query,
        );
    }
    async upsert(
        dto: UpsertPermissionDto,
        actor: string,
        tx?: Prisma.TransactionClient,
    ) {
        try {
            return await runInTransaction(
                this.prisma,
                tx,
                async (db) => {
                    await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                    const context = await this.assert(
                        actor,
                        'permissions.update',
                        db,
                    );
                    const grants = [...new Set(dto.Permissions)];
                    this.allowGrants(context, grants);
                    if (dto.Target === 'ROLE') {
                        if (dto.TargetId)
                            this.allowGrants(
                                context,
                                (
                                    await this.requireRole(dto.TargetId, db)
                                ).rolePermissions.map((row) => row.Permission),
                            );
                        const values = {
                            Name: dto.Role!.Name,
                            NameKey: dto.Role!.Name.toLowerCase(),
                            ...(dto.Role!.Description === undefined
                                ? {}
                                : { Description: dto.Role!.Description }),
                        };
                        const role = dto.TargetId
                            ? await db.role.update({
                                  where: { Id: dto.TargetId },
                                  data: {
                                      ...values,
                                      rolePermissions: {
                                          deleteMany: {},
                                          create: grants.map((Permission) => ({
                                              Permission,
                                          })),
                                      },
                                  },
                                  include: includeRole,
                              })
                            : await db.role.create({
                                  data: {
                                      ...values,
                                      rolePermissions: {
                                          create: grants.map((Permission) => ({
                                              Permission,
                                          })),
                                      },
                                  },
                                  include: includeRole,
                              });
                        await recordActivity(db, {
                            actorId: actor,
                            action: 'role.saved',
                            entity: 'Role',
                            entityId: role.Id,
                            changes: { permissions: grants },
                        });
                        return role.rolePermissions;
                    }
                    await this.protectUser(context, dto.TargetId!, db);
                    const current = await db.userPermission.findMany({
                        where: { UserId: dto.TargetId },
                    });
                    this.allowGrants(
                        context,
                        current.map((row) => row.Permission),
                    );
                    await db.userPermission.deleteMany({
                        where: { UserId: dto.TargetId },
                    });
                    if (grants.length)
                        await db.userPermission.createMany({
                            data: grants.map((Permission) => ({
                                UserId: dto.TargetId!,
                                Permission,
                                GrantedByUserId: actor,
                            })),
                        });
                    await recordActivity(db, {
                        actorId: actor,
                        action: 'permissions.replaced',
                        entity: 'User',
                        entityId: dto.TargetId!,
                        changes: { permissions: grants },
                    });
                    return db.userPermission.findMany({
                        where: { UserId: dto.TargetId },
                        orderBy: { Permission: 'asc' },
                    });
                },
                { timeout: 15000 },
            );
        } catch (error) {
            if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2002'
            )
                throw problem('role_conflict');
            throw error;
        }
    }
    async deleteRole(id: string, actor: string, tx?: Prisma.TransactionClient) {
        return runInTransaction(
            this.prisma,
            tx,
            async (db) => {
                await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                const context = await this.assert(actor, 'roles.delete', db);
                this.allowGrants(
                    context,
                    (await this.requireRole(id, db)).rolePermissions.map(
                        (row) => row.Permission,
                    ),
                );
                const result = roleRecord(
                    await db.role.delete({ where: { Id: id } }),
                );
                await recordActivity(db, {
                    actorId: actor,
                    action: 'role.deleted',
                    entity: 'Role',
                    entityId: id,
                });
                return result;
            },
            { timeout: 15000 },
        );
    }
    async syncRoleUsers(
        id: string,
        userIds: string[],
        actor: string,
        mode: MembershipMode = 'replace',
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(
            this.prisma,
            tx,
            async (db) => {
                await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                const context = await this.assert(actor, 'users.update', db);
                this.allowGrants(
                    context,
                    (await this.requireRole(id, db)).rolePermissions.map(
                        (row) => row.Permission,
                    ),
                );
                const current = (
                    await db.userRoleBinding.findMany({ where: { RoleId: id } })
                ).map((row) => row.UserId);
                for (const userId of new Set(
                    mode === 'replace' ? [...current, ...userIds] : userIds,
                ))
                    await this.protectUser(context, userId, db);
                const next =
                    mode === 'add'
                        ? [...new Set([...current, ...userIds])]
                        : mode === 'remove'
                          ? current.filter((value) => !userIds.includes(value))
                          : [...new Set(userIds)];
                await db.userRoleBinding.deleteMany({ where: { RoleId: id } });
                if (next.length)
                    await db.userRoleBinding.createMany({
                        data: next.map((UserId) => ({ UserId, RoleId: id })),
                    });
                await recordActivity(db, {
                    actorId: actor,
                    action: 'role.members.changed',
                    entity: 'Role',
                    entityId: id,
                    changes: { userIds: next, mode },
                });
                return (
                    await db.userRoleBinding.findMany({
                        where: { RoleId: id },
                        include: { user: true },
                        orderBy: [
                            { user: { FirstName: 'asc' } },
                            { user: { LastName: 'asc' } },
                            { UserId: 'asc' },
                        ],
                    })
                ).map(membershipUser);
            },
            { timeout: 15000 },
        );
    }
    async syncUserRoles(
        id: string,
        roleIds: string[],
        actor: string,
        mode: MembershipMode = 'replace',
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(
            this.prisma,
            tx,
            async (db) => {
                await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                const context = await this.assert(actor, 'users.update', db);
                await this.protectUser(context, id, db);
                const current = await db.userRoleBinding.findMany({
                    where: { UserId: id },
                    include: { role: { include: includeRole } },
                });
                for (const row of current)
                    this.allowGrants(
                        context,
                        row.role.rolePermissions.map(
                            (value) => value.Permission,
                        ),
                    );
                for (const roleId of new Set(roleIds))
                    this.allowGrants(
                        context,
                        (
                            await this.requireRole(roleId, db)
                        ).rolePermissions.map((row) => row.Permission),
                    );
                const currentIds = current.map((row) => row.RoleId);
                const next =
                    mode === 'add'
                        ? [...new Set([...currentIds, ...roleIds])]
                        : mode === 'remove'
                          ? currentIds.filter(
                                (value) => !roleIds.includes(value),
                            )
                          : [...new Set(roleIds)];
                await db.userRoleBinding.deleteMany({ where: { UserId: id } });
                if (next.length)
                    await db.userRoleBinding.createMany({
                        data: next.map((RoleId) => ({ UserId: id, RoleId })),
                    });
                await recordActivity(db, {
                    actorId: actor,
                    action: 'user.roles.changed',
                    entity: 'User',
                    entityId: id,
                    changes: { roleIds: next, mode },
                });
                return (
                    await db.userRoleBinding.findMany({
                        where: { UserId: id },
                        include: { role: true },
                        orderBy: [{ role: { Name: 'asc' } }, { RoleId: 'asc' }],
                    })
                ).map((row) => ({
                    UserId: row.UserId,
                    RoleId: row.RoleId,
                    role: roleRecord(row.role),
                }));
            },
            { timeout: 15000 },
        );
    }
    async findAll(query: PermissionQueryDto, tx?: Prisma.TransactionClient) {
        const db = tx ?? this.prisma;
        const roleWhere: Prisma.RoleWhereInput = {
            ...(query.targetId ? { Id: query.targetId } : {}),
            ...(query.search
                ? {
                      OR: [
                          {
                              Name: {
                                  contains: query.search,
                                  mode: 'insensitive',
                              },
                          },
                          {
                              Description: {
                                  contains: query.search,
                                  mode: 'insensitive',
                              },
                          },
                      ],
                  }
                : {}),
        };
        const userWhere: Prisma.UserWhereInput = {
            userPermissions: { some: {} },
            ...(query.targetId ? { Id: query.targetId } : {}),
            ...(query.search
                ? {
                      OR: [
                          {
                              Email: {
                                  contains: query.search,
                                  mode: 'insensitive',
                              },
                          },
                          {
                              DisplayName: {
                                  contains: query.search,
                                  mode: 'insensitive',
                              },
                          },
                      ],
                  }
                : {}),
        };
        const paging = {
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
        };
        const [roles, roleTotal, users, userTotal] = await Promise.all([
            query.target === 'USER'
                ? []
                : db.role.findMany({
                      where: roleWhere,
                      include: includeRole,
                      ...paging,
                      orderBy: [{ CreatedAt: query.sortOrder }, { Id: 'asc' }],
                  }),
            query.target === 'USER' ? 0 : db.role.count({ where: roleWhere }),
            query.target === 'ROLE'
                ? []
                : db.user.findMany({
                      where: userWhere,
                      include: includeUser,
                      ...paging,
                      orderBy: [{ CreatedAt: query.sortOrder }, { Id: 'asc' }],
                  }),
            query.target === 'ROLE' ? 0 : db.user.count({ where: userWhere }),
        ]);
        const hasMore =
            Math.max(roleTotal, userTotal) > query.page * query.pageSize;
        return {
            rolePermissions: roles.map((role) => ({
                RoleId: role.Id,
                role: roleRecord(role),
                Permissions: role.rolePermissions.map((row) => row.Permission),
            })),
            userPermissions: users.map((user) => ({
                UserId: user.Id,
                user: {
                    Id: user.Id,
                    Email: user.Email,
                    FirstName: user.FirstName,
                    MiddleName: user.MiddleName,
                    LastName: user.LastName,
                },
                Permissions: user.userPermissions.map((row) => row.Permission),
            })),
            total: roleTotal + userTotal,
            roleTotal,
            userTotal,
            page: query.page,
            pageSize: query.pageSize,
            hasMore,
            ...(hasMore ? { nextPage: query.page + 1 } : {}),
        };
    }
}
