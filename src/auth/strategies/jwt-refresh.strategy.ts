import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { Request } from 'express';
import { problem } from '../../common/filters/api-exception.filter';
@Injectable()
export class JwtRefreshStrategy extends PassportStrategy(
    Strategy,
    'jwt-refresh',
) {
    constructor(config: ConfigService) {
        super({
            jwtFromRequest: ExtractJwt.fromExtractors([
                (req: Request) => req?.cookies?.refreshToken ?? null,
            ]),
            secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
            algorithms: ['HS256'],
            passReqToCallback: true,
        });
    }
    validate(req: Request, payload: { tokenType: string }) {
        if (payload.tokenType !== 'refresh')
            throw problem('invalid_refresh_token');
        return { refreshToken: req.cookies.refreshToken as string };
    }
}
