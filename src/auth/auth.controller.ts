import {
    Body,
    Controller,
    Get,
    HttpCode,
    Param,
    Patch,
    Post,
    Query,
    Req,
    Res,
    UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { Public } from './decorators/public.decorator';
import { Global } from './decorators/global.decorator';
import { Permission } from './decorators/permission.decorator';
import { PassportLocalGuard } from './guards/passport-local.guard';
import { OptionalJwtAuthGuard } from './guards/optional.guard';
import { JwtRefreshGuard } from './guards/jwt-refresh.guard';
import {
    LoginDto,
    EmailDto,
    RegisterDto,
    TokenDto,
    ResetPasswordDto,
    ChangePasswordDto,
    LegacyPasswordDto,
} from './dto/auth.dto';
import {
    MobileLoginDto,
    MobileRefreshDto,
    MobileLogoutDto,
} from './dto/mobile-auth.dto';
import { EmptyDto, IdDto } from '../common/dto/page-query.dto';
type AuthRequest = Request & {
    user: {
        id: string;
        account: NonNullable<Awaited<ReturnType<UsersService['findAccount']>>>;
    };
};
@Controller('auth')
export class AuthController {
    constructor(
        private readonly auth: AuthService,
        private readonly users: UsersService,
        private readonly config: ConfigService,
    ) {}
    private cookieOptions() {
        const production = this.config.get('NODE_ENV') === 'production';
        return {
            httpOnly: true,
            secure: production,
            sameSite: production ? ('strict' as const) : ('lax' as const),
            path: '/',
        };
    }
    private cookie(res: Response, token: string) {
        res.cookie('refreshToken', token, {
            ...this.cookieOptions(),
            maxAge:
                Number(this.config.get('REFRESH_TOKEN_TTL_DAYS')) * 86400000,
        });
    }
    @Public()
    @Post('login')
    @HttpCode(200)
    @UseGuards(PassportLocalGuard)
    async login(
        @Req()
        req: Request & {
            user: NonNullable<Awaited<ReturnType<UsersService['findAccount']>>>;
        },
        @Res({ passthrough: true }) res: Response,
        @Body() _body: LoginDto,
        @Query() _query: EmptyDto,
    ) {
        const session = await this.auth.signIn(req.user);
        this.cookie(res, session.refreshToken);
        return { token: session.accessToken };
    }
    @Public()
    @Post('refresh')
    @HttpCode(200)
    @UseGuards(JwtRefreshGuard)
    async refresh(
        @Req() req: Request,
        @Res({ passthrough: true }) res: Response,
        @Body() _body: EmptyDto,
        @Query() _query: EmptyDto,
    ) {
        const session = await this.auth.refresh(req.cookies.refreshToken);
        this.cookie(res, session.refreshToken);
        return { token: session.accessToken };
    }
    @Public()
    @Post('logout')
    @HttpCode(200)
    async logout(
        @Req() req: Request,
        @Res({ passthrough: true }) res: Response,
        @Body() _body: EmptyDto,
        @Query() _query: EmptyDto,
    ) {
        await this.auth.logout(
            typeof req.cookies?.refreshToken === 'string'
                ? req.cookies.refreshToken
                : undefined,
        );
        res.clearCookie('refreshToken', this.cookieOptions());
        return { message: 'Logged out successfully' };
    }
    @Public() @Post('mobile/login') @HttpCode(200) mobileLogin(
        @Body() body: MobileLoginDto,
        @Query() _query: EmptyDto,
    ) {
        return this.auth.mobileSignIn(
            body.Username,
            body.Password,
            body.DeviceId,
        );
    }
    @Public() @Post('mobile/refresh') @HttpCode(200) mobileRefresh(
        @Body() body: MobileRefreshDto,
        @Query() _query: EmptyDto,
    ) {
        return this.auth.mobileRefresh(body.DeviceId, body.RefreshToken);
    }
    @Public() @Post('mobile/logout') @HttpCode(200) mobileLogout(
        @Body() body: MobileLogoutDto,
        @Query() _query: EmptyDto,
    ) {
        return this.auth.mobileLogout(body.DeviceId, body.RefreshToken);
    }
    @Public() @Get('check') @UseGuards(OptionalJwtAuthGuard) check(
        @Req() req: AuthRequest,
        @Query() _query: EmptyDto,
    ) {
        return this.auth.check(req.user?.account ?? null);
    }
    @Global() @Get('profile') profile(
        @Req() req: AuthRequest,
        @Query() _query: EmptyDto,
    ) {
        return this.users.findById({ userId: req.user.id });
    }
    @Global() @Post('accept-terms-policy') accept(
        @Req() req: AuthRequest,
        @Body() _body: EmptyDto,
        @Query() _query: EmptyDto,
    ) {
        return this.users.acceptTermsPolicy(req.user.id);
    }
    @Global() @Post('change-password') @HttpCode(200) changePassword(
        @Req() req: AuthRequest,
        @Body() body: ChangePasswordDto,
        @Query() _query: EmptyDto,
    ) {
        return this.auth.changePassword(
            req.user.id,
            body.oldPassword,
            body.newPassword,
        );
    }
    @Patch('reset-password/:id') @Permission('users.update') resetUserPassword(
        @Param() params: IdDto,
        @Req() req: AuthRequest,
        @Query() _query: EmptyDto,
    ) {
        return this.users.resetPassword({
            userId: params.id,
            actor: req.user.id,
        });
    }
    @Public() @Post('register') @HttpCode(202) async register(
        @Body() body: RegisterDto,
        @Query() _query: EmptyDto,
    ) {
        await this.auth.register(body.email, body.password, body.display_name);
        return { verification_required: true };
    }
    @Public() @Post('verify-email') @HttpCode(204) async verify(
        @Body() body: TokenDto,
        @Query() _query: EmptyDto,
    ) {
        await this.auth.verifyEmail(body.token);
    }
    @Public() @Post('verification-email') @HttpCode(202) async resend(
        @Body() body: EmailDto,
        @Query() _query: EmptyDto,
    ) {
        await this.auth.resendVerification(body.email);
        return { accepted: true };
    }
    @Public() @Post('password/forgot') @HttpCode(202) async forgot(
        @Body() body: EmailDto,
        @Query() _query: EmptyDto,
    ) {
        await this.auth.forgotPassword(body.email);
        return { accepted: true };
    }
    @Public() @Post('password/reset') @HttpCode(204) async reset(
        @Body() body: ResetPasswordDto,
        @Query() _query: EmptyDto,
    ) {
        await this.auth.resetPassword(body.token, body.new_password);
    }
    @Global() @Patch('password') @HttpCode(204) async password(
        @Req() req: AuthRequest,
        @Body() body: LegacyPasswordDto,
        @Query() _query: EmptyDto,
    ) {
        await this.auth.changePassword(
            req.user.id,
            body.current_password,
            body.new_password,
        );
    }
}
