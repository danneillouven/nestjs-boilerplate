import { recordActivity } from '../activity/activity-audit';
import { setActor } from '../common/observability/operation-context';
import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID, randomBytes } from 'node:crypto';
import { hashPassword, verifyPassword } from '../common/utils/password.util';
import { UsersService } from '../users/users.service';
import { PermissionsService } from '../permissions/permissions.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../core/redis.service';
import { runInTransaction } from '../common/utils/transaction.util';
import { problem } from '../common/filters/api-exception.filter';
import { AuthMailerService } from './services/auth-mailer.service';
type Account = NonNullable<Awaited<ReturnType<UsersService['findAccount']>>>;
type MobilePayload = {
    id: string;
    deviceId: string;
    sessionId: string;
    tokenId: string;
    credentialVersion: number;
    tokenType: string;
};
const hash = (value: string) =>
    createHash('sha256').update(value).digest('hex');
@Injectable()
export class AuthService {
    constructor(
        private readonly users: UsersService,
        private readonly jwt: JwtService,
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly permissions: PermissionsService,
        private readonly config: ConfigService,
        private readonly mailer: AuthMailerService,
    ) {}
    private assertActive<T extends Account | null>(
        user: T,
    ): asserts user is Exclude<T, null> {
        if (!user || !user.IsActive) throw problem('account_disabled');
        if (!user.EmailVerifiedAt) throw problem('email_not_verified');
    }
    async validateCredentials(
        credentials: { email: string; password: string },
        tx?: Prisma.TransactionClient,
    ) {
        const identifier = credentials.email.trim().toLowerCase();
        const mobile = identifier
            .replace(/^09(?=\d{9}$)/, '+639')
            .replace(/^639(?=\d{9}$)/, '+639');
        const user =
            (await this.users.findAuthTokenByEmail(identifier, tx)) ??
            (await this.users.findAuthTokenByContactNumber(mobile, tx)) ??
            (await this.users.findAuthTokenByUsername(identifier, tx));
        // Always compare a valid bcrypt hash, including unknown accounts.
        const valid = await verifyPassword(
            credentials.password,
            user?.UserCredentials?.PasswordHash ??
                '$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxW3ZRGN8bEFUN5GqPBtKRWQK6W',
        );
        if (!user || !valid) throw problem('invalid_credentials');
        this.assertActive(user);
        setActor(user.Id);
        return user;
    }
    async assertSession(
        id: string,
        version: number,
        tx?: Prisma.TransactionClient,
    ) {
        const user = await this.users.findAccount(id, tx);
        this.assertActive(user);
        if (user.UserCredentials?.CredentialVersion !== version)
            throw problem('invalid_access_token');
        return user;
    }
    private async buildTokenPayload(
        user: Account,
        tx?: Prisma.TransactionClient,
    ) {
        const context = await this.permissions.context(user.Id, tx);
        return {
            id: user.Id,
            firstName: user.FirstName,
            middleName: user.MiddleName,
            lastName: user.LastName,
            profilePicturePath: user.ProfilePicturePath,
            isAdmin: context.isAdmin,
            permissions: context.permissions,
            changePassword: user.UserCredentials?.ResetPassword ?? false,
            isTermsAccepted: !!user.TermsAcceptedAt,
            isPrivacyAccepted: !!user.PrivacyAcceptedAt,
        };
    }
    private accessToken(
        id: string,
        credentialVersion: number,
        extra: Record<string, unknown> = {},
    ) {
        return this.jwt.signAsync(
            { id, credentialVersion, tokenType: 'access', ...extra },
            { expiresIn: Number(this.config.get('ACCESS_TOKEN_TTL_SECONDS')) },
        );
    }
    private refreshExpiry() {
        return new Date(
            Date.now() +
                Number(this.config.get('REFRESH_TOKEN_TTL_DAYS')) * 86400000,
        );
    }
    private refreshToken(user: Account, familyId: string) {
        return this.jwt.signAsync(
            {
                id: user.Id,
                credentialVersion: user.UserCredentials!.CredentialVersion,
                tokenType: 'refresh',
                familyId,
                tokenId: randomUUID(),
            },
            {
                expiresIn:
                    Number(this.config.get('REFRESH_TOKEN_TTL_DAYS')) * 86400,
            },
        );
    }
    private async createRefreshSession(
        userId: string,
        familyId: string,
        refreshToken: string,
        tx?: Prisma.TransactionClient,
    ) {
        await runInTransaction(this.prisma, tx, async (db) => {
            await db.refreshSession.create({
                data: {
                    UserId: userId,
                    FamilyId: familyId,
                    TokenHash: hash(refreshToken),
                    ExpiresAt: this.refreshExpiry(),
                },
            });
            await db.userCredentials.update({
                where: { UserId: userId },
                data: { LastLogin: new Date() },
            });
            await recordActivity(db, {
                actorId: userId,
                action: 'session.created',
                entity: 'User',
                entityId: userId,
            });
        });
    }
    async signIn(user: Account) {
        const familyId = randomUUID();
        const refreshToken = await this.refreshToken(user, familyId);
        await this.createRefreshSession(user.Id, familyId, refreshToken);
        return {
            accessToken: await this.accessToken(
                user.Id,
                user.UserCredentials!.CredentialVersion,
            ),
            refreshToken,
        };
    }
    private async rotateRefreshSession(
        raw: string,
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(
            this.prisma,
            tx,
            async (db) => {
                await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                const session = await db.refreshSession.findUnique({
                    where: { TokenHash: hash(raw) },
                });
                if (!session) return { outcome: 'invalid' as const };
                if (
                    session.State !== 'active' ||
                    session.ExpiresAt <= new Date()
                ) {
                    if (session.State === 'rotated') {
                        await db.refreshSession.updateMany({
                            where: {
                                UserId: session.UserId,
                                FamilyId: session.FamilyId,
                            },
                            data: { State: 'revoked' },
                        });
                        await recordActivity(db, {
                            action: 'session.rotated',
                            entity: 'User',
                            entityId: session.UserId,
                            outcome: 'rejected',
                            changes: { status: 'replayed' },
                        });
                    }
                    return { outcome: 'invalid' as const };
                }
                const user = await this.users.findAccount(session.UserId, db);
                if (!user || !user.IsActive || !user.EmailVerifiedAt) {
                    await db.refreshSession.updateMany({
                        where: {
                            UserId: session.UserId,
                            FamilyId: session.FamilyId,
                        },
                        data: { State: 'revoked' },
                    });
                    await recordActivity(db, {
                        action: 'session.rotated',
                        entity: 'User',
                        entityId: session.UserId,
                        outcome: 'rejected',
                        changes: { status: 'blocked' },
                    });
                    return { outcome: 'blocked' as const };
                }
                const refreshToken = await this.refreshToken(
                    user,
                    session.FamilyId,
                );
                await db.refreshSession.update({
                    where: { Id: session.Id },
                    data: { State: 'rotated' },
                });
                await db.refreshSession.create({
                    data: {
                        UserId: user.Id,
                        FamilyId: session.FamilyId,
                        TokenHash: hash(refreshToken),
                        ExpiresAt: this.refreshExpiry(),
                    },
                });
                await recordActivity(db, {
                    actorId: user.Id,
                    action: 'session.rotated',
                    entity: 'User',
                    entityId: user.Id,
                });
                return { outcome: 'rotated' as const, user, refreshToken };
            },
            { timeout: 15000 },
        );
    }
    async refresh(raw: string) {
        const result = await this.rotateRefreshSession(raw);
        if (result.outcome === 'invalid')
            throw problem('invalid_refresh_token');
        if (result.outcome === 'blocked') throw problem('account_disabled');
        return {
            accessToken: await this.accessToken(
                result.user.Id,
                result.user.UserCredentials!.CredentialVersion,
            ),
            refreshToken: result.refreshToken,
        };
    }
    async logout(raw: string | undefined, tx?: Prisma.TransactionClient) {
        if (!raw) return;
        await runInTransaction(this.prisma, tx, async (db) => {
            await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
            const session = await db.refreshSession.findUnique({
                where: { TokenHash: hash(raw) },
            });
            if (session) {
                await db.refreshSession.updateMany({
                    where: {
                        UserId: session.UserId,
                        FamilyId: session.FamilyId,
                    },
                    data: { State: 'revoked' },
                });
                await recordActivity(db, {
                    actorId: session.UserId,
                    action: 'session.revoked',
                    entity: 'User',
                    entityId: session.UserId,
                });
            }
        });
    }
    async check(user: Account | null, tx?: Prisma.TransactionClient) {
        if (!user)
            return {
                loggedIn: false,
                isTermsAccepted: false,
                isPrivacyAccepted: false,
                routes: [],
                message: 'Missing or invalid access token',
            };
        const payload = await this.buildTokenPayload(user, tx);
        return {
            loggedIn: true,
            ...payload,
            email: user.Email,
            username: user.Username,
            contactNumber: user.ContactNumber,
            roles: (await this.permissions.context(user.Id, tx)).roles,
            routes: payload.permissions,
            message:
                payload.isTermsAccepted && payload.isPrivacyAccepted
                    ? 'User is logged in'
                    : 'User has not accepted terms and privacy',
        };
    }
    private mobileKey(id: string, deviceId: string) {
        return `auth:mobile:${id}:${hash(deviceId)}`;
    }
    async mobileSignIn(username: string, password: string, deviceId: string) {
        const user = await this.validateCredentials({
            email: username,
            password,
        });
        return this.issueMobileTokens(user, deviceId, randomUUID());
    }
    private async verifyMobile(deviceId: string, refreshToken: string) {
        let payload: MobilePayload;
        try {
            payload = await this.jwt.verifyAsync<MobilePayload>(refreshToken, {
                algorithms: ['HS256'],
            });
        } catch {
            throw problem('invalid_refresh_token');
        }
        if (
            payload.tokenType !== 'mobile-refresh' ||
            payload.deviceId !== deviceId ||
            !payload.id ||
            !payload.tokenId ||
            !payload.sessionId
        )
            throw problem('invalid_refresh_token');
        const user = await this.assertSession(
            payload.id,
            payload.credentialVersion,
        );
        return { user, payload };
    }
    async mobileRefresh(deviceId: string, refreshToken: string) {
        const { user, payload } = await this.verifyMobile(
            deviceId,
            refreshToken,
        );
        return this.issueMobileTokens(
            user,
            deviceId,
            payload.sessionId,
            payload.tokenId,
        );
    }
    async mobileLogout(deviceId: string, refreshToken: string) {
        const { user, payload } = await this.verifyMobile(
            deviceId,
            refreshToken,
        );
        const revoked = await this.redis.revoke(
            this.mobileKey(user.Id, deviceId),
            payload.tokenId,
        );
        await recordActivity(this.prisma, {
            actorId: user.Id,
            action: 'mobile.session.revoked',
            entity: 'MobileSession',
            entityId: payload.sessionId,
            outcome: revoked ? 'success' : 'rejected',
        });
        if (!revoked) throw problem('invalid_refresh_token');
        return { message: 'Mobile session revoked' };
    }
    private async issueMobileTokens(
        user: Account,
        deviceId: string,
        sessionId: string,
        oldId?: string,
    ) {
        const tokenId = randomUUID();
        const payload = {
            id: user.Id,
            deviceId,
            sessionId,
            tokenId,
            credentialVersion: user.UserCredentials!.CredentialVersion,
            tokenType: 'mobile-refresh',
        };
        const refreshToken = await this.jwt.signAsync(payload, {
            expiresIn: 604800,
        });
        const accessToken = await this.accessToken(
            user.Id,
            payload.credentialVersion,
            { deviceId, sessionId },
        );
        const profile = await this.buildTokenPayload(user);
        const key = this.mobileKey(user.Id, deviceId);
        if (oldId) {
            if (!(await this.redis.rotate(key, oldId, tokenId, 604800)))
                throw problem('invalid_refresh_token');
        } else await this.redis.set(key, tokenId, 604800);
        try {
            await recordActivity(this.prisma, {
                actorId: user.Id,
                action: oldId
                    ? 'mobile.session.rotated'
                    : 'mobile.session.created',
                entity: 'MobileSession',
                entityId: sessionId,
            });
        } catch (error) {
            await this.redis.revoke(key, tokenId);
            throw error;
        }
        return {
            userId: user.Id,
            accessToken,
            refreshToken,
            accessTokenExpiresInSeconds: Number(
                this.config.get('ACCESS_TOKEN_TTL_SECONDS'),
            ),
            offlineValidUntil: new Date(Date.now() + 604800000).toISOString(),
            profile,
        };
    }
    private async createPasswordAccount(
        email: string,
        passwordHash: string,
        token: string,
        displayName: string | null,
        tx?: Prisma.TransactionClient,
    ) {
        try {
            await runInTransaction(this.prisma, tx, async (db) => {
                const user = await db.user.create({
                    data: {
                        Email: email,
                        FirstName: displayName ?? '',
                        DisplayName: displayName,
                        UserCredentials: {
                            create: {
                                PasswordHash: passwordHash,
                                CredentialVersion: randomInt(1, 1073741824),
                                ResetPassword: false,
                            },
                        },
                        verificationTokens: {
                            create: {
                                TokenHash: hash(token),
                                ExpiresAt: new Date(Date.now() + 86400000),
                            },
                        },
                    },
                });
                await recordActivity(db, {
                    action: 'account.registered',
                    entity: 'User',
                    entityId: user.Id,
                });
            });
            return true;
        } catch (error) {
            if (!(
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2002'
            ))
                throw error;
        }
        return false;
    }
    private async deliver(action: string, send: () => Promise<unknown>) {
        try {
            await send();
        } catch (error) {
            await recordActivity(this.prisma, {
                action,
                entity: 'EmailDelivery',
                outcome: 'failure',
            });
            throw error;
        }
        await recordActivity(this.prisma, { action, entity: 'EmailDelivery' });
    }
    async register(
        email: string,
        password: string,
        displayName: string | null,
    ) {
        const token = randomBytes(32).toString('base64url');
        const passwordHash = await hashPassword(password, 12);
        const created = await this.createPasswordAccount(
            email,
            passwordHash,
            token,
            displayName,
        );
        if (created)
            await this.deliver('email.verification.delivered', () =>
                this.mailer.verification(email, token),
            );
    }
    async verifyEmail(raw: string, tx?: Prisma.TransactionClient) {
        const result = await runInTransaction(this.prisma, tx, async (db) => {
            await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
            const token = await db.emailVerificationToken.findUnique({
                where: { TokenHash: hash(raw) },
                include: { user: true },
            });
            if (!token || token.UsedAt || !token.user.IsActive)
                return 'invalid';
            if (token.ExpiresAt <= new Date()) return 'expired';
            await db.emailVerificationToken.update({
                where: { TokenHash: token.TokenHash },
                data: { UsedAt: new Date() },
            });
            await db.user.update({
                where: { Id: token.UserId },
                data: { EmailVerifiedAt: new Date() },
            });
            await recordActivity(db, {
                actorId: token.UserId,
                action: 'email.verified',
                entity: 'User',
                entityId: token.UserId,
            });
            return 'consumed';
        });
        if (result !== 'consumed')
            throw problem(
                result === 'expired'
                    ? 'verification_token_expired'
                    : 'verification_token_invalid',
            );
    }
    private async replaceEmailToken(
        email: string,
        token: string,
        kind: 'verification' | 'reset',
        tx?: Prisma.TransactionClient,
    ) {
        return runInTransaction(this.prisma, tx, async (db) => {
            await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
            const user = await db.user.findUnique({ where: { Email: email } });
            if (
                !user ||
                !user.IsActive ||
                (kind === 'verification'
                    ? !!user.EmailVerifiedAt
                    : !user.EmailVerifiedAt)
            )
                return false;
            const data = {
                UserId: user.Id,
                TokenHash: hash(token),
                ExpiresAt: new Date(
                    Date.now() + (kind === 'verification' ? 86400000 : 1800000),
                ),
            };
            if (kind === 'verification') {
                await db.emailVerificationToken.deleteMany({
                    where: { UserId: user.Id },
                });
                await db.emailVerificationToken.create({ data });
            } else {
                await db.passwordResetToken.deleteMany({
                    where: { UserId: user.Id },
                });
                await db.passwordResetToken.create({ data });
            }
            await recordActivity(db, {
                action:
                    kind === 'verification'
                        ? 'email.verification.requested'
                        : 'password.reset.requested',
                entity: 'User',
                entityId: user.Id,
            });
            return true;
        });
    }
    async resendVerification(email: string) {
        const token = randomBytes(32).toString('base64url');
        if (await this.replaceEmailToken(email, token, 'verification'))
            await this.deliver('email.verification.delivered', () =>
                this.mailer.verification(email, token),
            );
    }
    async forgotPassword(email: string) {
        const token = randomBytes(32).toString('base64url');
        if (await this.replaceEmailToken(email, token, 'reset'))
            await this.deliver('email.password-reset.delivered', () =>
                this.mailer.passwordReset(email, token),
            );
    }
    async resetPassword(
        raw: string,
        password: string,
        tx?: Prisma.TransactionClient,
    ) {
        const passwordHash = await hashPassword(password, 12);
        const result = await runInTransaction(this.prisma, tx, async (db) => {
            await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
            const token = await db.passwordResetToken.findUnique({
                where: { TokenHash: hash(raw) },
                include: { user: true },
            });
            if (
                !token ||
                token.UsedAt ||
                !token.user.IsActive ||
                !token.user.EmailVerifiedAt
            )
                return 'invalid';
            if (token.ExpiresAt <= new Date()) return 'expired';
            await db.userCredentials.update({
                where: { UserId: token.UserId },
                data: {
                    PasswordHash: passwordHash,
                    ResetPassword: false,
                    CredentialVersion: { increment: 1 },
                },
            });
            await db.passwordResetToken.update({
                where: { TokenHash: token.TokenHash },
                data: { UsedAt: new Date() },
            });
            await this.users.revokeSessions(token.UserId, db);
            await db.user.update({
                where: { Id: token.UserId },
                data: { UpdatedAt: new Date() },
            });
            await recordActivity(db, {
                actorId: token.UserId,
                action: 'password.reset',
                entity: 'User',
                entityId: token.UserId,
            });
            return 'consumed';
        });
        if (result !== 'consumed')
            throw problem(
                result === 'expired'
                    ? 'reset_token_expired'
                    : 'reset_token_invalid',
            );
    }
    async changePassword(
        userId: string,
        oldPassword: string,
        newPassword: string,
        tx?: Prisma.TransactionClient,
    ) {
        await runInTransaction(
            this.prisma,
            tx,
            async (db) => {
                await db.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                const user = await this.users.findAccount(userId, db);
                this.assertActive(user);
                if (
                    !user.UserCredentials ||
                    !(await verifyPassword(
                        oldPassword,
                        user.UserCredentials.PasswordHash,
                    ))
                )
                    throw problem('current_password_invalid');
                if (
                    await verifyPassword(
                        newPassword,
                        user.UserCredentials.PasswordHash,
                    )
                )
                    throw problem('password_unchanged');
                await this.users.setCredentials(
                    userId,
                    await hashPassword(newPassword, 12),
                    false,
                    db,
                );
                await db.user.update({
                    where: { Id: userId },
                    data: { UpdatedAt: new Date() },
                });
                await recordActivity(db, {
                    actorId: userId,
                    action: 'password.changed',
                    entity: 'User',
                    entityId: userId,
                });
            },
            { timeout: 15000 },
        );
        return { message: 'Password changed successfully' };
    }
}
