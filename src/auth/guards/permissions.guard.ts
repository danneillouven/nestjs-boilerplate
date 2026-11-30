import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSION_KEY } from '../decorators/permission.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { PermissionAccessService } from '../services/permission-access.service';
import { problem } from '../../common/filters/api-exception.filter';
@Injectable()
export class PermissionsGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly access: PermissionAccessService,
    ) {}
    async canActivate(context: ExecutionContext) {
        if (
            this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
                context.getHandler(),
                context.getClass(),
            ])
        )
            return true;
        const request = context.switchToHttp().getRequest();
        if (
            request.user?.account?.UserCredentials?.ResetPassword &&
            ![
                '/api/auth/change-password',
                '/api/auth/password',
                '/api/auth/accept-terms-policy',
            ].includes(request.path.replace(/\/+$/, '').toLowerCase())
        )
            throw problem('password_change_required');
        const metadata = this.reflector.getAllAndOverride<{
            permission: string;
        }>(PERMISSION_KEY, [context.getHandler(), context.getClass()]);
        return this.access.assertAccess(request.user.id, metadata?.permission);
    }
}
