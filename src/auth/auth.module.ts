import { PermissionMatcherService } from './services/permission-matcher.service';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { UsersModule } from '../users/users.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { CoreModule } from '../core/core.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthMailerService } from './services/auth-mailer.service';
import { PermissionAccessService } from './services/permission-access.service';
import { LocalStrategy } from './strategies/local.strategy';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtRefreshStrategy } from './strategies/jwt-refresh.strategy';
import { PassportLocalGuard } from './guards/passport-local.guard';
import { PassportJwtAuthGuard } from './guards/passport-jwt.guard';
import { OptionalJwtAuthGuard } from './guards/optional.guard';
import { JwtRefreshGuard } from './guards/jwt-refresh.guard';
import { PermissionsGuard } from './guards/permissions.guard';
@Module({
    imports: [
        UsersModule,
        PermissionsModule,
        CoreModule,
        PassportModule,
        JwtModule.registerAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                secret: config.getOrThrow<string>('JWT_SECRET'),
                signOptions: { algorithm: 'HS256' },
            }),
        }),
    ],
    controllers: [AuthController],
    providers: [
        AuthService,
        AuthMailerService,
        PermissionAccessService,
        PermissionMatcherService,
        LocalStrategy,
        JwtStrategy,
        JwtRefreshStrategy,
        PassportLocalGuard,
        PassportJwtAuthGuard,
        OptionalJwtAuthGuard,
        JwtRefreshGuard,
        PermissionsGuard,
    ],
    exports: [AuthService, PassportJwtAuthGuard, PermissionsGuard],
})
export class AuthModule {}
