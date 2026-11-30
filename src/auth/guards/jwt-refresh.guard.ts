import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { problem } from '../../common/filters/api-exception.filter';
@Injectable()
export class JwtRefreshGuard extends AuthGuard('jwt-refresh') {
    handleRequest<TUser>(error: unknown, user: TUser): TUser {
        if (error || !user) throw problem('invalid_refresh_token');
        return user;
    }
}
