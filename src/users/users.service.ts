import { recordActivity } from '../activity/activity-audit';
import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
import { hashPassword, verifyPassword } from '../common/utils/password.util';
import { PrismaService } from '../prisma/prisma.service';
import {
    PermissionsService,
    AccessContext,
} from '../permissions/permissions.service';
import { MinioService } from '../minio/minio.service';
import { runInTransaction } from '../common/utils/transaction.util';
import { problem } from '../common/filters/api-exception.filter';
import { UpsertUserDto } from './dto/upsert-user.dto';
import { UpdateUserDto, UpdateProfileDto } from './dto/update-user.dto';
import { PageQueryDto, UserListQueryDto } from '../common/dto/page-query.dto';
const userInclude = {
    UserCredentials: true,
    userRoles: {
        include: { role: true },
        orderBy: { role: { Name: 'asc' as const } },
    },
    userPermissions: { orderBy: { Permission: 'asc' as const } },
};
type UserModel = Prisma.UserGetPayload<{ include: typeof userInclude }>;
export function userResponse(user: UserModel) {
    return {
        Id: user.Id,
        FirstName: user.FirstName,
        MiddleName: user.MiddleName,
        LastName: user.LastName,
        Username: user.Username,
        Email: user.Email,
        ContactNumber: user.ContactNumber,
        ProfilePicturePath: user.ProfilePicturePath,
        IsActive: user.IsActive,
        CreatedAt: user.CreatedAt,
        UpdatedAt: user.UpdatedAt,
        EmailVerifiedAt: user.EmailVerifiedAt,
        LastSignInAt: user.UserCredentials?.LastLogin ?? null,
        ChangePassword: user.UserCredentials?.ResetPassword ?? false,
        SystemRole: user.SystemRole,
        TermsAcceptedAt: user.TermsAcceptedAt,
        PrivacyAcceptedAt: user.PrivacyAcceptedAt,
        userRoles: user.userRoles.map((row) => ({
            UserId: user.Id,
            RoleId: row.RoleId,
            role: {
                Id: row.role.Id,
                Name: row.role.Name,
                Description: row.role.Description,
            },
        })),
        userPermissions: user.userPermissions,
    };
}
@Injectable()
export class UsersService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly permissions: PermissionsService,
        private readonly minio: MinioService,
    ) {}
    async findAccount(userId: string, tx?: Prisma.TransactionClient) {
        return (tx ?? this.prisma).user.findUnique({
            where: { Id: userId },
            include: userInclude,
        });
    }
    async findById(input: { userId: string }, tx?: Prisma.TransactionClient) {
        const user = await this.findAccount(input.userId, tx);
        if (!user) throw problem('user_not_found');
        return userResponse(user);
    }
    async findAuthTokenByEmail(email: string, tx?: Prisma.TransactionClient) {
        return (tx ?? this.prisma).user.findUnique({
            where: { Email: email },
            include: userInclude,
        });
    }
    async findAuthTokenByContactNumber(
        contact: string,
        tx?: Prisma.TransactionClient,
    ) {
        return (tx ?? this.prisma).user.findUnique({
            where: { ContactNumber: contact },
            include: userInclude,
        });
    }
    async findAuthTokenByUsername(
        username: string,
        tx?: Prisma.TransactionClient,
    ) {
        return (tx ?? this.prisma).user.findUnique({
            where: { Username: username },
            include: userInclude,
        });
    }
    private async username(
        first: string,
        last: string,
        db: Prisma.TransactionClient,
        exclude?: string,
    ) {
        const base =
            (
                first
                    .trim()
                    .split(/\s+/)
                    .map((part) => part[0] ?? '')
                    .join('') + last
            )
                .toLowerCase()
                .replace(/[^a-z0-9_.-]/g, '')
                .slice(0, 80) || 'user';
        let name = base,
            suffix = 1;
        while (
            await db.user.findFirst({
                where: {
                    Username: name,
                    ...(exclude ? { Id: { not: exclude } } : {}),
                },
                select: { Id: true },
            })
        )
            name = `${base}${suffix++}`;
        return name;
    }
    async searchUsers(query: UserListQueryDto, tx?: Prisma.TransactionClient) {
        const db = tx ?? this.prisma;
        const where: Prisma.UserWhereInput = {
            ...(query.isActive === undefined
                ? {}
                : { IsActive: query.isActive }),
            ...(query.roleIds?.length
                ? { userRoles: { some: { RoleId: { in: query.roleIds } } } }
                : {}),
            ...(query.search
                ? {
                      OR: [
                          'Email',
                          'Username',
                          'ContactNumber',
                          'DisplayName',
                      ].map((key) => ({
                          [key]: {
                              contains: query.search,
                              mode: 'insensitive',
                          },
                      })),
                  }
                : {}),
        };
        const [users, total] = await Promise.all([
            db.user.findMany({
                where,
                include: userInclude,
                skip: (query.page - 1) * query.pageSize,
                take: query.pageSize,
                orderBy: [
                    { FirstName: query.sortOrder },
                    { LastName: query.sortOrder },
                    { Id: query.sortOrder },
                ],
            }),
            db.user.count({ where }),
        ]);
        const hasMore = query.page * query.pageSize < total;
        return {
            users: users.map(userResponse),
            total,
            page: query.page,
            pageSize: query.pageSize,
            hasMore,
            ...(hasMore ? { nextPage: query.page + 1 } : {}),
        };
    }
    private async archivedUser(
        user: Prisma.UserArchiveGetPayload<object>,
        db: Prisma.TransactionClient,
    ) {
        const [credentials, bindings] = await Promise.all([
            db.userCredentialsArchive.findUnique({
                where: { UserId: user.Id },
            }),
            db.userRoleBindingArchive.findMany({ where: { UserId: user.Id } }),
        ]);
        const roles = await db.role.findMany({
            where: { Id: { in: bindings.map((row) => row.RoleId) } },
            orderBy: { Name: 'asc' },
        });
        const grants = user.DirectGrants as {
            Id: string;
            UserId: string;
            Permission: string;
            GrantedByUserId: string | null;
            CreatedAt: string;
        }[];
        const { DirectGrants, ...account } = user;
        return {
            ...userResponse({
                ...account,
                UserCredentials: credentials,
                userRoles: roles.map((role) => ({
                    UserId: user.Id,
                    RoleId: role.Id,
                    role,
                })),
                userPermissions: grants.map((row) => ({
                    ...row,
                    CreatedAt: new Date(row.CreatedAt),
                })),
            }),
            ArchivedAt: user.ArchivedAt,
        };
    }
    async searchArchivedUsers(
        query: PageQueryDto,
        tx?: Prisma.TransactionClient,
    ) {
        const db = tx ?? this.prisma;
        const where: Prisma.UserArchiveWhereInput = query.search
            ? {
                  OR: [
                      'Email',
                      'Username',
                      'ContactNumber',
                      'FirstName',
                      'MiddleName',
                      'LastName',
                  ].map((key) => ({
                      [key]: { contains: query.search, mode: 'insensitive' },
                  })),
              }
            : {};
        const [rows, total] = await Promise.all([
            db.userArchive.findMany({
                where,
                skip: (query.page - 1) * query.pageSize,
                take: query.pageSize,
                orderBy: [
                    { FirstName: query.sortOrder },
                    { LastName: query.sortOrder },
                    { Id: query.sortOrder },
                ],
            }),
            db.userArchive.count({ where }),
        ]);
        const hasMore = query.page * query.pageSize < total;
        return {
            users: await Promise.all(
                rows.map((row) => this.archivedUser(row, db)),
            ),
            total,
            page: query.page,
            pageSize: query.pageSize,
            hasMore,
            ...(hasMore ? { nextPage: query.page + 1 } : {}),
        };
    }
    private async protectManaged(
        context: AccessContext,
        userId: string,
        db: Prisma.TransactionClient,
        archived = false,
    ) {
        if (context.isAdmin) return;
        const user = archived
            ? await db.userArchive.findUnique({ where: { Id: userId } })
            : await db.user.findUnique({ where: { Id: userId } });
        if (!user) throw problem('user_not_found');
        if (user.SystemRole === 'admin') throw problem('admin_required');
        let grants: string[];
        if (archived) {
            const snapshot = await db.userArchive.findUniqueOrThrow({
                where: { Id: userId },
            });
            const roles = await db.userRoleBindingArchive.findMany({
                where: { UserId: userId },
            });
            const permissions = await db.rolePermission.findMany({
                where: { RoleId: { in: roles.map((row) => row.RoleId) } },
            });
            grants = [
                ...(snapshot.DirectGrants as { Permission: string }[]).map(
                    (row) => row.Permission,
                ),
                ...permissions.map((row) => row.Permission),
            ];
        } else grants = await this.permissions.grants(userId, db);
        if (grants.some((key) => !context.permissions.includes(key)))
            throw problem('admin_required');
    }
    private async protectLastAdmin(
        user: UserModel,
        db: Prisma.TransactionClient,
    ) {
        if (
            user.SystemRole === 'admin' &&
            user.IsActive &&
            user.EmailVerifiedAt &&
            (await db.user.count({
                where: {
                    SystemRole: 'admin',
                    IsActive: true,
                    EmailVerifiedAt: { not: null },
                },
            })) <= 1
        )
            throw problem('last_admin');
    }
    async revokeSessions(userId: string, tx?: Prisma.TransactionClient) {
        await (tx ?? this.prisma).refreshSession.updateMany({
            where: { UserId: userId, State: { not: 'revoked' } },
            data: { State: 'revoked' },
        });
    }
    async setCredentials(
        userId: string,
        passwordHash: string,
        mustChange: boolean,
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(this.prisma, tx, async (db) => {
            await db.userCredentials.update({
                where: { UserId: userId },
                data: {
                    PasswordHash: passwordHash,
                    ResetPassword: mustChange,
                    CredentialVersion: { increment: 1 },
                },
            });
            await db.passwordResetToken.deleteMany({
                where: { UserId: userId },
            });
            await this.revokeSessions(userId, db);
        });
    }
    private async applyAssignments(
        id: string,
        dto: UpdateUserDto,
        actor: string,
        context: AccessContext,
        db: Prisma.TransactionClient,
    ) {
        if (dto.RoleId !== undefined) {
            const role = await db.role.findUnique({
                where: { Id: dto.RoleId },
                include: { rolePermissions: true },
            });
            if (!role) throw problem('invalid_assignment');
            if (
                !context.isAdmin &&
                role.rolePermissions.some(
                    (row) => !context.permissions.includes(row.Permission),
                )
            )
                throw problem('admin_required');
            await db.userRoleBinding.deleteMany({ where: { UserId: id } });
            await db.userRoleBinding.create({
                data: { UserId: id, RoleId: dto.RoleId },
            });
        }
        if (dto.Permissions !== undefined) {
            await this.permissions.assert(actor, 'permissions.update', db);
            if (
                dto.Permissions.some(
                    (key) => !context.permissions.includes(key),
                )
            )
                throw problem('admin_required');
            await db.userPermission.deleteMany({ where: { UserId: id } });
            if (dto.Permissions.length)
                await db.userPermission.createMany({
                    data: [...new Set(dto.Permissions)].map((Permission) => ({
                        UserId: id,
                        Permission,
                        GrantedByUserId: actor,
                    })),
                });
        }
    }
    async createUser(
        input: { data: UpsertUserDto; actor: string },
        tx?: Prisma.TransactionClient,
    ) {
        const { data: dto, actor } = input;
        const hash = await hashPassword(
            dto.Password ?? `Aa1!${randomBytes(16).toString('base64url')}`,
            12,
        );
        try {
            return await runInTransaction(
                this.prisma,
                tx,
                async (db) => {
                    await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                    const context = await this.permissions.assert(
                        actor,
                        'users.create',
                        db,
                    );
                    if (!context.isAdmin && dto.SystemRole === 'admin')
                        throw problem('admin_required');
                    const matches = await db.user.findMany({
                        where: {
                            OR: [
                                { Email: dto.Email },
                                ...(dto.Id ? [{ Id: dto.Id }] : []),
                                ...(dto.ContactNumber
                                    ? [{ ContactNumber: dto.ContactNumber }]
                                    : []),
                            ],
                        },
                        include: userInclude,
                    });
                    if (
                        matches.length > 1 ||
                        (dto.Id && matches.some((user) => user.Id !== dto.Id))
                    )
                        throw problem('email_conflict');
                    const existing = matches[0];
                    if (existing) {
                        await this.permissions.assert(
                            actor,
                            'users.update',
                            db,
                        );
                        await this.protectManaged(context, existing.Id, db);
                        if (
                            existing.Id === actor &&
                            (dto.IsActive === false ||
                                (dto.SystemRole &&
                                    dto.SystemRole !== existing.SystemRole))
                        )
                            throw problem('self_modification_forbidden');
                        if (dto.IsActive === false || dto.SystemRole === 'user')
                            await this.protectLastAdmin(existing, db);
                    }
                    const { Id, Password, RoleId, Permissions, ...fields } =
                        dto;
                    const names = {
                        FirstName: dto.FirstName,
                        MiddleName: dto.MiddleName ?? null,
                        LastName: dto.LastName,
                    };
                    const values = {
                        DisplayName:
                            [names.FirstName, names.MiddleName, names.LastName]
                                .filter(Boolean)
                                .join(' ') || null,
                        ...fields,
                        ...names,
                        ContactNumber: dto.ContactNumber ?? null,
                        ProfilePicturePath: dto.ProfilePicturePath ?? null,
                        EmailVerifiedAt:
                            existing?.EmailVerifiedAt ?? new Date(),
                        Username: await this.username(
                            names.FirstName,
                            names.LastName,
                            db,
                            existing?.Id,
                        ),
                    };
                    const user = existing
                        ? await db.user.update({
                              where: { Id: existing.Id },
                              data: values,
                          })
                        : await db.user.create({
                              data: {
                                  ...values,
                                  ...(Id ? { Id } : {}),
                                  UserCredentials: {
                                      create: {
                                          PasswordHash: hash,
                                          CredentialVersion: randomInt(
                                              1,
                                              1073741824,
                                          ),
                                          ResetPassword: true,
                                      },
                                  },
                              },
                          });
                    if (existing && Password)
                        await this.setCredentials(user.Id, hash, true, db);
                    if (
                        existing &&
                        (existing.Email !== dto.Email ||
                            dto.SystemRole !== undefined ||
                            dto.IsActive === false)
                    ) {
                        if (existing.Email !== dto.Email) {
                            await db.emailVerificationToken.deleteMany({
                                where: { UserId: user.Id },
                            });
                            await db.passwordResetToken.deleteMany({
                                where: { UserId: user.Id },
                            });
                            await db.user.update({
                                where: { Id: user.Id },
                                data: { EmailVerifiedAt: new Date() },
                            });
                        }
                        await this.revokeSessions(user.Id, db);
                    }
                    await this.applyAssignments(
                        user.Id,
                        { ...dto, Password: Password ?? undefined },
                        actor,
                        context,
                        db,
                    );
                    await recordActivity(db, {
                        actorId: actor,
                        action: existing ? 'user.updated' : 'user.created',
                        entity: 'User',
                        entityId: user.Id,
                        changes: {
                            fields: [
                                ...Object.keys(dto),
                                ...(dto.Password ? ['credentials'] : []),
                            ],
                        },
                    });
                    return this.findById({ userId: user.Id }, db);
                },
                { timeout: 15000 },
            );
        } catch (error) {
            if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                ['P2002', 'P2003'].includes(error.code)
            )
                throw problem(
                    error.code === 'P2002'
                        ? 'email_conflict'
                        : 'invalid_assignment',
                );
            throw error;
        }
    }
    async updateUser(
        input: { userId: string; data: UpdateUserDto; actor: string },
        tx?: Prisma.TransactionClient,
    ) {
        const { userId: id, data: dto, actor } = input;
        try {
            return await runInTransaction(
                this.prisma,
                tx,
                async (db) => {
                    await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                    const context = await this.permissions.assert(
                        actor,
                        'users.update',
                        db,
                    );
                    const current = await this.findAccount(id, db);
                    if (!current) throw problem('user_not_found');
                    await this.protectManaged(context, id, db);
                    if (!context.isAdmin && dto.SystemRole !== undefined)
                        throw problem('admin_required');
                    if (
                        id === actor &&
                        (dto.IsActive === false ||
                            (dto.SystemRole !== undefined &&
                                dto.SystemRole !== current.SystemRole))
                    )
                        throw problem('self_modification_forbidden');
                    if (dto.SystemRole === 'user' || dto.IsActive === false)
                        await this.protectLastAdmin(current, db);
                    const { Password, RoleId, Permissions, ...data } = dto;
                    const changesName =
                        dto.FirstName !== undefined ||
                        dto.MiddleName !== undefined ||
                        dto.LastName !== undefined;
                    const changingEmail =
                        dto.Email !== undefined && dto.Email !== current.Email;
                    await db.user.update({
                        where: { Id: id },
                        data: {
                            ...data,
                            ...(changesName
                                ? {
                                      DisplayName:
                                          [
                                              dto.FirstName ??
                                                  current.FirstName,
                                              dto.MiddleName === undefined
                                                  ? current.MiddleName
                                                  : dto.MiddleName,
                                              dto.LastName ?? current.LastName,
                                          ]
                                              .filter(Boolean)
                                              .join(' ') || null,
                                      Username: await this.username(
                                          dto.FirstName ?? current.FirstName,
                                          dto.LastName ?? current.LastName,
                                          db,
                                          id,
                                      ),
                                  }
                                : {}),
                            ...(changingEmail
                                ? { EmailVerifiedAt: new Date() }
                                : {}),
                        },
                    });
                    if (changingEmail) {
                        await db.emailVerificationToken.deleteMany({
                            where: { UserId: id },
                        });
                        await db.passwordResetToken.deleteMany({
                            where: { UserId: id },
                        });
                    }
                    if (Password)
                        await this.setCredentials(
                            id,
                            await hashPassword(Password, 12),
                            true,
                            db,
                        );
                    await this.applyAssignments(id, dto, actor, context, db);
                    if (
                        changingEmail ||
                        dto.SystemRole !== undefined ||
                        dto.IsActive === false
                    )
                        await this.revokeSessions(id, db);
                    await recordActivity(db, {
                        actorId: actor,
                        action: 'user.updated',
                        entity: 'User',
                        entityId: id,
                        changes: {
                            fields: [
                                ...Object.keys(dto),
                                ...(dto.Password ? ['credentials'] : []),
                            ],
                        },
                    });
                    return this.findById({ userId: id }, db);
                },
                { timeout: 15000 },
            );
        } catch (error) {
            if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                ['P2002', 'P2003'].includes(error.code)
            )
                throw problem(
                    error.code === 'P2002'
                        ? 'email_conflict'
                        : 'invalid_assignment',
                );
            throw error;
        }
    }
    async updateProfile(
        userId: string,
        dto: UpdateProfileDto,
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(this.prisma, tx, async (db) => {
            await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
            const current = await this.findAccount(userId, db);
            if (!current) throw problem('user_not_found');
            const changed =
                dto.FirstName !== undefined ||
                dto.MiddleName !== undefined ||
                dto.LastName !== undefined;
            await db.user.update({
                where: { Id: userId },
                data: {
                    ...dto,
                    ...(changed
                        ? {
                              DisplayName:
                                  [
                                      dto.FirstName ?? current.FirstName,
                                      dto.MiddleName === undefined
                                          ? current.MiddleName
                                          : dto.MiddleName,
                                      dto.LastName ?? current.LastName,
                                  ]
                                      .filter(Boolean)
                                      .join(' ') || null,
                              Username: await this.username(
                                  dto.FirstName ?? current.FirstName,
                                  dto.LastName ?? current.LastName,
                                  db,
                                  userId,
                              ),
                          }
                        : {}),
                },
            });
            await recordActivity(db, {
                actorId: userId,
                action: 'profile.updated',
                entity: 'User',
                entityId: userId,
                changes: { fields: Object.keys(dto) },
            });
            return this.findById({ userId }, db);
        });
    }
    async archiveUser(
        input: { userId: string; actor: string },
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(
            this.prisma,
            tx,
            async (db) => {
                await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                const context = await this.permissions.assert(
                    input.actor,
                    'users.update',
                    db,
                );
                const user = await this.findAccount(input.userId, db);
                if (!user) throw problem('user_not_found');
                await this.protectManaged(context, user.Id, db);
                if (user.Id === input.actor)
                    throw problem('self_modification_forbidden');
                await this.protectLastAdmin(user, db);
                if (await db.userArchive.findUnique({ where: { Id: user.Id } }))
                    throw problem('archive_conflict');
                const {
                    UserCredentials,
                    userRoles,
                    userPermissions,
                    ...account
                } = user;
                await db.userArchive.create({
                    data: {
                        ...account,
                        DirectGrants: userPermissions.map((row) => ({
                            ...row,
                            CreatedAt: row.CreatedAt.toISOString(),
                        })),
                    },
                });
                if (UserCredentials)
                    await db.userCredentialsArchive.create({
                        data: {
                            ...UserCredentials,
                            CredentialVersion:
                                UserCredentials.CredentialVersion + 1,
                        },
                    });
                if (userRoles.length)
                    await db.userRoleBindingArchive.createMany({
                        data: userRoles.map((row) => ({
                            UserId: user.Id,
                            RoleId: row.RoleId,
                        })),
                    });
                await db.user.delete({ where: { Id: user.Id } });
                await recordActivity(db, {
                    actorId: input.actor,
                    action: 'user.archived',
                    entity: 'User',
                    entityId: input.userId,
                });
            },
            { timeout: 15000 },
        );
    }
    async unarchiveUser(
        input: { userId: string; actor: string },
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(
            this.prisma,
            tx,
            async (db) => {
                await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                const context = await this.permissions.assert(
                    input.actor,
                    'users.update',
                    db,
                );
                const archived = await db.userArchive.findUnique({
                    where: { Id: input.userId },
                });
                if (!archived) throw problem('user_not_found');
                await this.protectManaged(context, archived.Id, db, true);
                if (
                    await db.user.findFirst({
                        where: {
                            OR: [
                                { Id: archived.Id },
                                { Email: archived.Email },
                                ...(archived.ContactNumber
                                    ? [
                                          {
                                              ContactNumber:
                                                  archived.ContactNumber,
                                          },
                                      ]
                                    : []),
                            ],
                        },
                    })
                )
                    throw problem('archive_conflict');
                const credentials = await db.userCredentialsArchive.findUnique({
                    where: { UserId: archived.Id },
                });
                if (!credentials) throw problem('archive_conflict');
                const bindings = await db.userRoleBindingArchive.findMany({
                    where: { UserId: archived.Id },
                });
                const roles = await db.role.findMany({
                    where: { Id: { in: bindings.map((row) => row.RoleId) } },
                    orderBy: { Name: 'asc' },
                });
                const { ArchivedAt, DirectGrants, ...account } = archived;
                await db.user.create({
                    data: {
                        ...account,
                        Username: await this.username(
                            account.FirstName,
                            account.LastName,
                            db,
                        ),
                        UserCredentials: {
                            create: {
                                PasswordHash: credentials.PasswordHash,
                                ResetPassword: credentials.ResetPassword,
                                CredentialVersion:
                                    credentials.CredentialVersion,
                                LastLogin: credentials.LastLogin,
                                CreatedAt: credentials.CreatedAt,
                            },
                        },
                        userRoles: {
                            create: roles.map((role) => ({ RoleId: role.Id })),
                        },
                    },
                });
                for (const grant of DirectGrants as {
                    Id: string;
                    Permission: string;
                    GrantedByUserId: string | null;
                    CreatedAt: string;
                }[]) {
                    const grantor = grant.GrantedByUserId
                        ? await db.user.findUnique({
                              where: { Id: grant.GrantedByUserId },
                              select: { Id: true },
                          })
                        : null;
                    await db.userPermission.create({
                        data: {
                            ...grant,
                            UserId: archived.Id,
                            CreatedAt: new Date(grant.CreatedAt),
                            GrantedByUserId: grantor?.Id ?? null,
                        },
                    });
                }
                await db.userCredentialsArchive.delete({
                    where: { UserId: archived.Id },
                });
                await db.userRoleBindingArchive.deleteMany({
                    where: { UserId: archived.Id },
                });
                await db.userArchive.delete({ where: { Id: archived.Id } });
                await recordActivity(db, {
                    actorId: input.actor,
                    action: 'user.restored',
                    entity: 'User',
                    entityId: input.userId,
                });
            },
            { timeout: 15000 },
        );
    }
    async deleteUser(
        input: { userId: string; actor: string },
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(
            this.prisma,
            tx,
            async (db) => {
                await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                const context = await this.permissions.assert(
                    input.actor,
                    'users.delete',
                    db,
                );
                const user = await this.findAccount(input.userId, db);
                if (!user) {
                    if (
                        !(await db.userArchive.findUnique({
                            where: { Id: input.userId },
                        }))
                    )
                        throw problem('user_not_found');
                    await this.protectManaged(context, input.userId, db, true);
                    await db.userCredentialsArchive.deleteMany({
                        where: { UserId: input.userId },
                    });
                    await db.userRoleBindingArchive.deleteMany({
                        where: { UserId: input.userId },
                    });
                    await db.userArchive.delete({
                        where: { Id: input.userId },
                    });
                    await recordActivity(db, {
                        actorId: input.actor,
                        action: 'user.deleted',
                        entity: 'User',
                        entityId: input.userId,
                    });
                    return;
                }
                await this.protectManaged(context, user.Id, db);
                if (user.Id === input.actor)
                    throw problem('self_modification_forbidden');
                await this.protectLastAdmin(user, db);
                await db.user.delete({ where: { Id: user.Id } });
                await recordActivity(db, {
                    actorId: input.actor,
                    action: 'user.deleted',
                    entity: 'User',
                    entityId: input.userId,
                });
            },
            { timeout: 15000 },
        );
    }
    async resetPassword(
        input: { userId: string; actor: string },
        tx?: Prisma.TransactionClient,
    ) {
        const newPassword = `Aa1!${randomBytes(16).toString('base64url')}`;
        const hash = await hashPassword(newPassword, 12);
        await runInTransaction(
            this.prisma,
            tx,
            async (db) => {
                await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                const context = await this.permissions.assert(
                    input.actor,
                    'users.update',
                    db,
                );
                if (!(await this.findAccount(input.userId, db)))
                    throw problem('user_not_found');
                await this.protectManaged(context, input.userId, db);
                await this.setCredentials(input.userId, hash, true, db);
                await recordActivity(db, {
                    actorId: input.actor,
                    action: 'credentials.reset',
                    entity: 'User',
                    entityId: input.userId,
                });
            },
            { timeout: 15000 },
        );
        return { newPassword };
    }
    async acceptTermsPolicy(userId: string, tx?: Prisma.TransactionClient) {
        return runInTransaction(this.prisma, tx, async (db) => {
            const now = new Date();
            const user = await db.user.update({
                where: { Id: userId },
                data: { TermsAcceptedAt: now, PrivacyAcceptedAt: now },
            });
            await recordActivity(db, {
                actorId: userId,
                action: 'terms.accepted',
                entity: 'User',
                entityId: userId,
            });
            return {
                TermsAcceptedAt: user.TermsAcceptedAt,
                PrivacyAcceptedAt: user.PrivacyAcceptedAt,
            };
        });
    }
    async updateProfilePicture(
        input: { userId: string; filePath: string },
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(this.prisma, tx, async (db) => {
            const user = await db.user.update({
                where: { Id: input.userId },
                data: { ProfilePicturePath: input.filePath },
            });
            await recordActivity(db, {
                actorId: input.userId,
                action: 'profile.picture.changed',
                entity: 'User',
                entityId: input.userId,
            });
            return user;
        });
    }
    async uploadProfilePicture(userId: string, file: Express.Multer.File) {
        const extension = require('node:path')
            .extname(file.originalname)
            .toLowerCase();
        const filename = `${userId}-${randomUUID()}${extension}`;
        await this.minio.uploadFile({
            file: file.buffer,
            filename,
            contentType: file.mimetype,
            metadata: {
                'uploaded-by': userId,
                'uploaded-at': new Date().toISOString(),
            },
        });
        try {
            const url = await this.minio.getSignedProfileUrl({ filename });
            await this.updateProfilePicture({ userId, filePath: filename });
            return { message: 'Profile picture uploaded successfully', url };
        } catch (error) {
            await this.minio.deleteFile(filename).catch(() => {});
            throw error;
        }
    }
    async getProfilePicture(userId: string) {
        const user = await this.findById({ userId });
        const path = user.ProfilePicturePath;
        return {
            url: path
                ? path.startsWith('https://')
                    ? path
                    : await this.minio.getSignedProfileUrl({ filename: path })
                : null,
        };
    }
}
