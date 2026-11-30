import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LoginDto } from '../dto/auth.dto';
import { validationPipe } from '../../common/utils/validation';
@Injectable()
export class PassportLocalGuard extends AuthGuard('local') {
    async canActivate(context: ExecutionContext) {
        const req = context.switchToHttp().getRequest();
        req.body = await validationPipe().transform(req.body, {
            type: 'body',
            metatype: LoginDto,
        });
        return super.canActivate(context) as Promise<boolean>;
    }
}
