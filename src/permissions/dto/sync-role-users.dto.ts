import {
    IsArray,
    IsIn,
    IsUUID,
    ArrayMaxSize,
    ValidateIf,
} from 'class-validator';
export type MembershipMode = 'replace' | 'add' | 'remove';
class MembershipDto {
    @ValidateIf((_obj, value) => value !== undefined)
    @IsIn(['replace', 'add', 'remove'])
    Mode: MembershipMode = 'replace';
}
export class SyncRoleUsersDto extends MembershipDto {
    @IsArray()
    @ArrayMaxSize(500)
    @IsUUID(undefined, { each: true })
    UserIds!: string[];
}
export class SyncUserRolesDto extends MembershipDto {
    @IsArray()
    @ArrayMaxSize(100)
    @IsUUID(undefined, { each: true })
    RoleIds!: string[];
}
