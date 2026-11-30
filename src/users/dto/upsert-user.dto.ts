import { emailPattern } from '../../common/utils/email';
import { Transform } from 'class-transformer';
import {
    IsArray,
    IsBoolean,
    IsEmail,
    IsIn,
    IsOptional,
    IsString,
    IsUUID,
    Matches,
    ArrayMaxSize,
    ValidateIf,
    ValidatorConstraint,
    ValidatorConstraintInterface,
    Validate,
} from 'class-validator';
import { MaxLength, MinLength } from '../../common/utils/string-length.util';
import { permissionKeys } from '../../common/permissions';
@ValidatorConstraint({ name: 'httpsUrl', async: false })
class HttpsUrl implements ValidatorConstraintInterface {
    validate(value: unknown) {
        try {
            return (
                typeof value === 'string' &&
                new URL(value).protocol === 'https:'
            );
        } catch {
            return false;
        }
    }
}
const trim = ({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value;
export class UpsertUserDto {
    @ValidateIf((_obj, value) => value !== undefined) @IsUUID() Id?: string;
    @Transform(({ value }) =>
        typeof value === 'string' ? value.trim().toLowerCase() : value,
    )
    @Matches(emailPattern)
    @MaxLength(254)
    Email!: string;
    @IsOptional()
    @IsString()
    @MinLength(8)
    @MaxLength(128)
    @Matches(
        /^(?=[\s\S]*[A-Z])(?=[\s\S]*[a-z])(?=[\s\S]*[0-9])(?=[\s\S]*[^A-Za-z0-9])[\s\S]*$/,
    )
    Password?: string | null;
    @Transform(trim)
    @IsString()
    @MinLength(1)
    @MaxLength(80)
    FirstName!: string;
    @IsOptional() @Transform(trim) @IsString() @MaxLength(80) MiddleName?:
        string | null;
    @Transform(trim) @IsString() @MaxLength(80) LastName!: string;
    @IsOptional()
    @Transform(({ value }) => {
        if (typeof value !== 'string') return value;
        const digits = value.replace(/\D/g, '');
        return /^09\d{9}$/.test(digits)
            ? '+63' + digits.slice(1)
            : /^639\d{9}$/.test(digits)
              ? '+' + digits
              : value.trim();
    })
    @Matches(/^\+[1-9]\d{7,14}$/)
    ContactNumber?: string | null;
    @IsOptional()
    @IsString()
    @MaxLength(2048)
    @Validate(HttpsUrl)
    ProfilePicturePath?: string | null;
    @ValidateIf((_obj, value) => value !== undefined)
    @IsBoolean()
    IsActive?: boolean;
    @ValidateIf((_obj, value) => value !== undefined) @IsUUID() RoleId?: string;
    @ValidateIf((_obj, value) => value !== undefined)
    @IsArray()
    @ArrayMaxSize(100)
    @IsIn(permissionKeys, { each: true })
    Permissions?: string[];
    @ValidateIf((_obj, value) => value !== undefined)
    @IsIn(['admin', 'user'])
    SystemRole?: 'admin' | 'user';
}
