import { emailPattern } from '../../common/utils/email';
import { Transform } from 'class-transformer';
import {
    IsEmail,
    IsString,
    Matches,
    IsOptional,
    ValidateIf,
    Validate,
    ValidatorConstraint,
    ValidatorConstraintInterface,
    ValidationArguments,
} from 'class-validator';
import { MaxLength, MinLength } from '../../common/utils/string-length.util';
const trim = ({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value;
export class LoginDto {
    @Transform(trim)
    @IsString()
    @MinLength(1)
    @MaxLength(254)
    username!: string;
    @IsString() @MinLength(1) @MaxLength(128) password!: string;
}
export class EmailDto {
    @Transform(({ value }) =>
        typeof value === 'string' ? value.trim().toLowerCase() : value,
    )
    @Matches(emailPattern)
    @MaxLength(254)
    email!: string;
}
export class RegisterDto extends EmailDto {
    @IsString()
    @MinLength(8)
    @MaxLength(128)
    @Matches(
        /^(?=[\s\S]*[A-Z])(?=[\s\S]*[a-z])(?=[\s\S]*[0-9])(?=[\s\S]*[^A-Za-z0-9])[\s\S]*$/,
    )
    password!: string;
    @IsOptional()
    @Transform(trim)
    @IsString()
    @MinLength(1)
    @MaxLength(80)
    display_name: string | null = null;
}
export class TokenDto {
    @IsString() @MinLength(1) @MaxLength(512) token!: string;
}
export class ResetPasswordDto extends TokenDto {
    @IsString()
    @MinLength(8)
    @MaxLength(128)
    @Matches(
        /^(?=[\s\S]*[A-Z])(?=[\s\S]*[a-z])(?=[\s\S]*[0-9])(?=[\s\S]*[^A-Za-z0-9])[\s\S]*$/,
    )
    new_password!: string;
}
@ValidatorConstraint({ name: 'matchesPassword', async: false })
class MatchesPassword implements ValidatorConstraintInterface {
    validate(value: unknown, args: ValidationArguments) {
        return value === (args.object as ChangePasswordDto).newPassword;
    }
}
export class ChangePasswordDto {
    @IsString() @MinLength(1) @MaxLength(128) oldPassword!: string;
    @IsString()
    @MinLength(8)
    @MaxLength(128)
    @Matches(
        /^(?=[\s\S]*[A-Z])(?=[\s\S]*[a-z])(?=[\s\S]*[0-9])(?=[\s\S]*[^A-Za-z0-9])[\s\S]*$/,
    )
    newPassword!: string;
    @IsString()
    @MinLength(1)
    @MaxLength(128)
    @Validate(MatchesPassword)
    confirmPassword!: string;
}
export class LegacyPasswordDto {
    @IsString() @MinLength(1) @MaxLength(128) current_password!: string;
    @IsString()
    @MinLength(8)
    @MaxLength(128)
    @Matches(
        /^(?=[\s\S]*[A-Z])(?=[\s\S]*[a-z])(?=[\s\S]*[0-9])(?=[\s\S]*[^A-Za-z0-9])[\s\S]*$/,
    )
    new_password!: string;
}
