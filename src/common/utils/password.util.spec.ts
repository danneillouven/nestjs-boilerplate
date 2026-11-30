import { hashPassword, verifyPassword } from './password.util';

describe('bcrypt password length boundary', () => {
    it('distinguishes passwords that differ after the 72-byte boundary', async () => {
        const head = 'Ab1!' + 'a'.repeat(68);
        const stored = await hashPassword(head + 'one', 4);
        expect(await verifyPassword(head + 'one', stored)).toBe(true);
        expect(await verifyPassword(head + 'two', stored)).toBe(false);
        expect(await verifyPassword(head, stored)).toBe(false);
    });
    it('preserves normal bcrypt hashes without accepting truncated candidates', async () => {
        const password = 'Ab1!' + 'a'.repeat(68);
        const stored = await hashPassword(password, 4);
        expect(stored).toMatch(/^\$2b\$/);
        expect(await verifyPassword(password, stored)).toBe(true);
        expect(await verifyPassword(password + 'extra', stored)).toBe(false);
    });
});
