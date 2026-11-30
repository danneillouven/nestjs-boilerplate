import { setActor } from '../../common/observability/operation-context';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthService } from '../auth.service';
import { problem } from '../../common/filters/api-exception.filter';
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
    constructor(
        config: ConfigService,
        private readonly auth: AuthService,
    ) {
        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
            algorithms: ['HS256'],
        });
    }
    async validate(payload: {
        id: string;
        credentialVersion: number;
        tokenType: string;
    }) {
        if (
            payload.tokenType !== 'access' ||
            typeof payload.id !== 'string' ||
            !Number.isInteger(payload.credentialVersion)
        )
            throw problem('invalid_access_token');
        const account = await this.auth.assertSession(
            payload.id,
            payload.credentialVersion,
        );
        setActor(account.Id);
        return { id: account.Id, account };
    }
}
