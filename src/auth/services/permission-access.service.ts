import { PermissionMatcherService } from './permission-matcher.service';
import { problem } from '../../common/filters/api-exception.filter';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PermissionsService } from '../../permissions/permissions.service';
@Injectable()
export class PermissionAccessService {
    constructor(
        private readonly permissions: PermissionsService,
        private readonly matcher: PermissionMatcherService,
    ) {}
    async assertAccess(
        userId: string,
        permission?: string,
        tx?: Prisma.TransactionClient,
    ) {
        if (permission) {
            const access = await this.permissions.context(userId, tx);
            const snapshot = this.matcher.compileSnapshot({
                isActive: true,
                isSuperAdmin: access.isAdmin,
                permissions: access.permissions,
            });
            if (!this.matcher.hasPermission(snapshot, permission))
                throw problem('permission_denied');
        }
        return true;
    }
}
