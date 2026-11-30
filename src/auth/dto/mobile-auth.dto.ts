import { IsNotEmpty, IsString } from 'class-validator';
import { MaxLength } from '../../common/utils/string-length.util';

export class MobileLoginDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(150)
    Username: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    Password: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    DeviceId: string;
}

export class MobileRefreshDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    DeviceId: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(4096)
    RefreshToken: string;
}

export class MobileLogoutDto extends MobileRefreshDto {}
