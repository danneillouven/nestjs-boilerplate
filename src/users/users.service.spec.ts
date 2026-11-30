import { UsersService } from './users.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { PermissionsService } from '../permissions/permissions.service';
import type { MinioService } from '../minio/minio.service';
describe('profile picture storage compensation', () => {
    it('removes only the new object if the database write fails', async () => {
        const failure = new Error('database unavailable');
        const prisma = {
            user: { update: jest.fn().mockRejectedValue(failure) },
        } as unknown as PrismaService;
        prisma.$transaction = jest.fn(async (operation) =>
            operation(prisma),
        ) as never;
        const storage = {
            uploadFile: jest.fn().mockResolvedValue(undefined),
            getSignedProfileUrl: jest
                .fn()
                .mockResolvedValue('https://storage.example.test/new'),
            deleteFile: jest.fn().mockResolvedValue(undefined),
        } as unknown as MinioService;
        const service = new UsersService(
            prisma,
            {} as PermissionsService,
            storage,
        );
        await expect(
            service.uploadProfilePicture('user-id', {
                originalname: 'photo.png',
                buffer: Buffer.from('png'),
                mimetype: 'image/png',
            } as Express.Multer.File),
        ).rejects.toBe(failure);
        const uploaded = (storage.uploadFile as jest.Mock).mock.calls[0][0]
            .filename;
        expect(uploaded).toMatch(/^user-id-[0-9a-f-]+\.png$/);
        expect(storage.deleteFile).toHaveBeenCalledWith(uploaded);
    });
    it('does not update the database when object upload fails', async () => {
        const prisma = {
            user: { update: jest.fn() },
        } as unknown as PrismaService;
        const storage = {
            uploadFile: jest
                .fn()
                .mockRejectedValue(new Error('storage unavailable')),
            deleteFile: jest.fn(),
        } as unknown as MinioService;
        const service = new UsersService(
            prisma,
            {} as PermissionsService,
            storage,
        );
        await expect(
            service.uploadProfilePicture('user-id', {
                originalname: 'photo.png',
                buffer: Buffer.from('png'),
                mimetype: 'image/png',
            } as Express.Multer.File),
        ).rejects.toThrow();
        expect(prisma.user.update).not.toHaveBeenCalled();
        expect(storage.deleteFile).not.toHaveBeenCalled();
    });
});
