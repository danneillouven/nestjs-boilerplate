import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    Patch,
    Post,
    Query,
    Req,
    UploadedFile,
    UseInterceptors,
    HttpCode,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { UsersService } from './users.service';
import { UpsertUserDto } from './dto/upsert-user.dto';
import { UpdateUserDto, UpdateProfileDto } from './dto/update-user.dto';
import { Permission } from '../auth/decorators/permission.decorator';
import { Global } from '../auth/decorators/global.decorator';
import {
    EmptyDto,
    IdDto,
    PageQueryDto,
    UserListQueryDto,
} from '../common/dto/page-query.dto';
import { problem } from '../common/filters/api-exception.filter';
@Controller('users')
export class UsersController {
    constructor(private readonly users: UsersService) {}
    @Post() @Permission('users.create') create(
        @Body() data: UpsertUserDto,
        @Req() req: { user: { id: string } },
        @Query() _query: EmptyDto,
    ) {
        return this.users.createUser({ data, actor: req.user.id });
    }
    @Patch(':id') @Permission('users.update') update(
        @Param() params: IdDto,
        @Body() data: UpdateUserDto,
        @Req() req: { user: { id: string } },
        @Query() _query: EmptyDto,
    ) {
        if (!Object.values(data).some((value) => value !== undefined))
            throw problem('validation_failed', {
                detail: 'One or more fields are invalid.',
                violations: [
                    {
                        field: '',
                        code: 'invalid_value',
                        message: 'Invalid value',
                    },
                ],
            });
        return this.users.updateUser({
            userId: params.id,
            data,
            actor: req.user.id,
        });
    }
    @Delete(':id') @HttpCode(204) @Permission('users.delete') delete(
        @Param() params: IdDto,
        @Req() req: { user: { id: string } },
        @Query() _query: EmptyDto,
    ) {
        return this.users.deleteUser({ userId: params.id, actor: req.user.id });
    }
    @Patch('archive/:id') @HttpCode(204) @Permission('users.update') archive(
        @Param() params: IdDto,
        @Req() req: { user: { id: string } },
        @Query() _query: EmptyDto,
    ) {
        return this.users.archiveUser({
            userId: params.id,
            actor: req.user.id,
        });
    }
    @Patch('unarchive/:id')
    @HttpCode(204)
    @Permission('users.update')
    unarchive(
        @Param() params: IdDto,
        @Req() req: { user: { id: string } },
        @Query() _query: EmptyDto,
    ) {
        return this.users.unarchiveUser({
            userId: params.id,
            actor: req.user.id,
        });
    }
    @Get() @Permission('users.read') list(@Query() query: UserListQueryDto) {
        return this.users.searchUsers(query);
    }
    @Get('archived') @Permission('users.read') archived(
        @Query() query: PageQueryDto,
    ) {
        return this.users.searchArchivedUsers(query);
    }
    @Get(':id') @Permission('users.read') get(
        @Param() params: IdDto,
        @Query() _query: EmptyDto,
    ) {
        return this.users.findById({ userId: params.id });
    }
    @Global()
    @Post('upload-profile-picture')
    @Permission('auth.update')
    @UseInterceptors(
        FileInterceptor('file', {
            limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
            fileFilter: (_req, file, callback) => {
                if (!file.mimetype.startsWith('image/'))
                    return callback(problem('invalid_image'), false);
                callback(null, true);
            },
        }),
    )
    upload(
        @UploadedFile() file: Express.Multer.File,
        @Req() req: { user: { id: string } },
        @Query() _query: EmptyDto,
    ) {
        if (!file) throw problem('missing_file');
        return this.users.uploadProfilePicture(req.user.id, file);
    }
    @Global() @Get(':id/profile-picture') @Permission('users.read') picture(
        @Param() params: IdDto,
        @Query() _query: EmptyDto,
    ) {
        return this.users.getProfilePicture(params.id);
    }
}
@Controller('profiles')
export class ProfilesController {
    constructor(private readonly users: UsersService) {}
    @Global() @Get('me') get(
        @Req() req: { user: { id: string } },
        @Query() _query: EmptyDto,
    ) {
        return this.users.findById({ userId: req.user.id });
    }
    @Global() @Patch('me') update(
        @Body() dto: UpdateProfileDto,
        @Req() req: { user: { id: string } },
        @Query() _query: EmptyDto,
    ) {
        if (!Object.values(dto).some((value) => value !== undefined))
            throw problem('validation_failed', {
                detail: 'One or more fields are invalid.',
                violations: [
                    {
                        field: '',
                        code: 'invalid_value',
                        message: 'Invalid value',
                    },
                ],
            });
        return this.users.updateProfile(req.user.id, dto);
    }
}
