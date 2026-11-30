import { Transform, Type } from 'class-transformer';
import {
    IsArray,
    ArrayMaxSize,
    IsBoolean,
    IsIn,
    IsInt,
    IsString,
    IsUUID,
    Max,
    Min,
    ValidateIf,
} from 'class-validator';
import { MaxLength } from '../utils/string-length.util';
export class EmptyDto {}
export class IdDto {
    @IsUUID() id!: string;
}
export class PageQueryDto {
    @ValidateIf((_obj, value) => value !== undefined)
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(1000000)
    page = 1;
    @ValidateIf((_obj, value) => value !== undefined)
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    pageSize = 10;
    @ValidateIf((_obj, value) => value !== undefined)
    @Transform(({ value }) =>
        typeof value === 'string' ? value.trim() : value,
    )
    @IsString()
    @MaxLength(254)
    search?: string;
    @ValidateIf((_obj, value) => value !== undefined)
    @IsIn(['asc', 'desc'])
    sortOrder: 'asc' | 'desc' = 'asc';
}
export class UserListQueryDto extends PageQueryDto {
    @ValidateIf((_obj, value) => value !== undefined)
    @Transform(({ value }) =>
        typeof value === 'string' ? value.split(',').filter(Boolean) : value,
    )
    @IsArray()
    @ArrayMaxSize(100)
    @IsUUID(undefined, { each: true })
    roleIds?: string[];
    @ValidateIf((_obj, value) => value !== undefined)
    @Transform(({ value }) =>
        value === 'true' ? true : value === 'false' ? false : value,
    )
    @IsBoolean()
    isActive?: boolean;
}
export class PermissionQueryDto extends PageQueryDto {
    pageSize = 20;
    sortOrder: 'asc' | 'desc' = 'desc';
    @ValidateIf((_obj, value) => value !== undefined)
    @IsIn(['ROLE', 'USER'])
    target?: 'ROLE' | 'USER';
    @ValidateIf((_obj, value) => value !== undefined)
    @IsUUID()
    targetId?: string;
}
