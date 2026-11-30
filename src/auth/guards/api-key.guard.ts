import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import { problem } from '../../common/filters/api-exception.filter';
@Injectable()
export class ApiKeyGuard implements CanActivate {
    constructor(private readonly config: ConfigService) {}
    canActivate(context: ExecutionContext) {
        const expected = this.config.get<string>('API_KEY');
        if (!expected) return true;
        const actual = Buffer.from(
            context.switchToHttp().getRequest().get('x-api-key') ?? '',
        );
        const required = Buffer.from(expected);
        if (
            actual.length !== required.length ||
            !timingSafeEqual(actual, required)
        )
            throw problem('invalid_api_key');
        return true;
    }
}
