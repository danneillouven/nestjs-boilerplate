import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    Post,
    Put,
    Query,
    Req,
    HttpCode,
} from '@nestjs/common';
import { PermissionsService } from './permissions.service';
import { Permission } from '../auth/decorators/permission.decorator';
import { Global } from '../auth/decorators/global.decorator';
import {
    EmptyDto,
    IdDto,
    PageQueryDto,
    PermissionQueryDto,
} from '../common/dto/page-query.dto';
import { UpsertPermissionDto } from './dto/upsert-permission.dto';
import { SyncRoleUsersDto, SyncUserRolesDto } from './dto/sync-role-users.dto';
@Controller('permissions')
export class PermissionsController {
    constructor(private readonly permissions: PermissionsService) {}
    @Global() @Get('roles') @Permission('roles.read') roles(
        @Query() query: PageQueryDto,
    ) {
        return this.permissions.listRoles(query);
    }
    @Global() @Get('roles/:id/users') @Permission('roles.read') roleUsers(
        @Param() params: IdDto,
        @Query() query: PageQueryDto,
    ) {
        return this.permissions.getRoleUsers(params.id, query);
    }
    @Global() @Put('roles/:id/users') @Permission('users.update') syncRoleUsers(
        @Param() params: IdDto,
        @Query() _query: EmptyDto,
        @Body() dto: SyncRoleUsersDto,
        @Req() req: { user: { id: string } },
    ) {
        return this.permissions.syncRoleUsers(
            params.id,
            dto.UserIds,
            req.user.id,
            dto.Mode,
        );
    }
    @Global() @Get('users/:id/roles') @Permission('users.read') userRoles(
        @Param() params: IdDto,
        @Query() query: PageQueryDto,
    ) {
        return this.permissions.getUserRoles(params.id, query);
    }
    @Global() @Put('users/:id/roles') @Permission('users.update') syncUserRoles(
        @Param() params: IdDto,
        @Query() _query: EmptyDto,
        @Body() dto: SyncUserRolesDto,
        @Req() req: { user: { id: string } },
    ) {
        return this.permissions.syncUserRoles(
            params.id,
            dto.RoleIds,
            req.user.id,
            dto.Mode,
        );
    }
    @Global() @Get('roles/:id') @Permission('roles.read') role(
        @Param() params: IdDto,
        @Query() _query: EmptyDto,
    ) {
        return this.permissions.getRoleById(params.id);
    }
    @Global() @Delete('roles/:id') @Permission('roles.delete') delete(
        @Param() params: IdDto,
        @Query() _query: EmptyDto,
        @Req() req: { user: { id: string } },
    ) {
        return this.permissions.deleteRole(params.id, req.user.id);
    }
    @Post() @HttpCode(200) @Permission('permissions.update') upsert(
        @Body() dto: UpsertPermissionDto,
        @Query() _query: EmptyDto,
        @Req() req: { user: { id: string } },
    ) {
        return this.permissions.upsert(dto, req.user.id);
    }
    @Global() @Get() @Permission('permissions.read') list(
        @Query() query: PermissionQueryDto,
    ) {
        return this.permissions.findAll(query);
    }
    @Global() @Get('available') @Permission('permissions.read') available(
        @Query() query: PageQueryDto,
    ) {
        return this.permissions.listAvailablePermissions(query);
    }
}
