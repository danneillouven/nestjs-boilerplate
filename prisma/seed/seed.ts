import { recordActivity } from '../../src/activity/activity-audit';
import { randomInt } from 'node:crypto';
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
    hashPassword,
    verifyPassword,
} from '../../src/common/utils/password.util';
import { runInTransaction } from '../../src/common/utils/transaction.util';
async function main() {
    const { DATABASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_DISPLAY_NAME } =
        process.env;
    if (
        !DATABASE_URL ||
        !ADMIN_EMAIL ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ADMIN_EMAIL.trim()) ||
        !ADMIN_PASSWORD ||
        ADMIN_PASSWORD.length < 8 ||
        ADMIN_PASSWORD.length > 128 ||
        !/[A-Z]/.test(ADMIN_PASSWORD) ||
        !/[a-z]/.test(ADMIN_PASSWORD) ||
        !/[0-9]/.test(ADMIN_PASSWORD) ||
        !/[^A-Za-z0-9]/.test(ADMIN_PASSWORD)
    )
        throw new Error('Invalid seed configuration');
    const prisma = new PrismaClient({ adapter: new PrismaPg(DATABASE_URL) });
    try {
        const created = await runInTransaction(
            prisma,
            undefined,
            async (tx) => {
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(187201)`;
                const email = ADMIN_EMAIL.trim().toLowerCase();
                const existing = await tx.user.findUnique({
                    where: { Email: email },
                });
                if (existing) {
                    if (
                        existing.SystemRole !== 'admin' ||
                        !existing.IsActive ||
                        !existing.EmailVerifiedAt
                    )
                        throw new Error('Admin seed account conflict');
                    return false;
                }
                const firstName = ADMIN_DISPLAY_NAME?.trim() ?? '';
                const base =
                    firstName
                        .split(/\s+/)
                        .map((part) => part[0] ?? '')
                        .join('')
                        .toLowerCase()
                        .replace(/[^a-z0-9_.-]/g, '')
                        .slice(0, 80) || 'user';
                let username = base,
                    suffix = 1;
                while (
                    await tx.user.findUnique({ where: { Username: username } })
                )
                    username = `${base}${suffix++}`;
                const user = await tx.user.create({
                    data: {
                        Email: email,
                        FirstName: firstName,
                        DisplayName: firstName || null,
                        Username: username,
                        SystemRole: 'admin',
                        EmailVerifiedAt: new Date(),
                        UserCredentials: {
                            create: {
                                PasswordHash: await hashPassword(
                                    ADMIN_PASSWORD,
                                    12,
                                ),
                                ResetPassword: false,
                            },
                        },
                    },
                });
                await recordActivity(tx, {
                    action: 'admin.seeded',
                    entity: 'User',
                    entityId: user.Id,
                });
                return true;
            },
            { timeout: 15000 },
        );
        console.log(created ? 'Admin created.' : 'Existing admin unchanged.');
    } finally {
        await prisma.$disconnect();
    }
}
void main().catch(() => {
    console.error(
        'Admin seed failed; check configuration and account conflicts.',
    );
    process.exitCode = 1;
});
