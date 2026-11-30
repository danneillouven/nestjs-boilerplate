import { PartialType, OmitType, PickType } from '@nestjs/mapped-types';
import { UpsertUserDto } from './upsert-user.dto';
import { IsString, Matches, ValidateIf } from 'class-validator';
import { MinLength, MaxLength } from '../../common/utils/string-length.util';
export class UpdateUserDto extends PartialType(
    OmitType(UpsertUserDto, ['Id', 'Password'] as const),
    { skipNullProperties: false },
) {
    @ValidateIf((_obj, value) => value !== undefined)
    @IsString()
    @MinLength(8)
    @MaxLength(128)
    @Matches(
        /^(?=[\s\S]*[A-Z])(?=[\s\S]*[a-z])(?=[\s\S]*[0-9])(?=[\s\S]*[^A-Za-z0-9])[\s\S]*$/,
    )
    Password?: string;
}
export class UpdateProfileDto extends PartialType(
    PickType(UpsertUserDto, [
        'FirstName',
        'MiddleName',
        'LastName',
        'ProfilePicturePath',
    ] as const),
    { skipNullProperties: false },
) {}
