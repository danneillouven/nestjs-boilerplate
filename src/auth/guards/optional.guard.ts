import { Injectable, HttpException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
    handleRequest<TUser>(error: unknown, user: TUser): TUser {
        if (
            error &&
            !(
                error instanceof HttpException &&
                [401, 403].includes(error.getStatus())
            )
        )
            throw error;
        return user || (null as TUser);
    }
}
