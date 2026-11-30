import * as bcrypt from 'bcrypt';
import { createHash } from 'node:crypto';

const prefix = '$bcrypt-sha256$';
const digest = (value: string) =>
    createHash('sha256').update(value).digest('base64');

/** bcrypt accepts 72 bytes; tagged hashes preserve the shared 128-character API contract. */
export async function hashPassword(
    value: string,
    rounds = 12,
): Promise<string> {
    if (Buffer.byteLength(value, 'utf8') > 72) {
        return prefix + (await bcrypt.hash(digest(value), rounds));
    }
    return bcrypt.hash(value, rounds);
}

export async function verifyPassword(
    value: string,
    stored: string,
): Promise<boolean> {
    if (stored.startsWith(prefix)) {
        return bcrypt.compare(digest(value), stored.slice(prefix.length));
    }
    const tooLong = Buffer.byteLength(value, 'utf8') > 72;
    const valid = await bcrypt.compare(tooLong ? digest(value) : value, stored);
    return !tooLong && valid;
}
