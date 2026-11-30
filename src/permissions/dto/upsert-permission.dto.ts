import { Transform, Type } from 'class-transformer';
import {
    IsArray,
    IsIn,
    IsOptional,
    IsString,
    IsUUID,
    ArrayMaxSize,
    ValidateIf,
    ValidateNested,
    IsDefined,
    IsObject,
} from 'class-validator';
import { MaxLength, MinLength } from '../../common/utils/string-length.util';
import { permissionKeys } from '../../common/permissions';
export class RoleInputDto {
    @Transform(({ value }) =>
        typeof value === 'string' ? value.trim() : value,
    )
    @IsString()
    @MinLength(1)
    @MaxLength(80)
    Name!: string;
    @IsOptional()
    @Transform(({ value }) =>
        typeof value === 'string' ? value.trim() : value,
    )
    @IsString()
    @MaxLength(500)
    Description?: string | null;
}
export class UpsertPermissionDto {
    @IsIn(['ROLE', 'USER']) Target!: 'ROLE' | 'USER';
    @ValidateIf((obj, value) => obj.Target === 'USER' || value !== undefined)
    @IsUUID()
    TargetId?: string;
    @ValidateIf((obj) => obj.Target === 'ROLE' || obj.Role !== undefined)
    @IsDefined()
    @IsObject()
    @ValidateNested()
    @Type(() => RoleInputDto)
    Role?: RoleInputDto;
    @IsArray()
    @ArrayMaxSize(100)
    @IsIn(permissionKeys, { each: true })
    Permissions!: string[];
}
