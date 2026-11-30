import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { UsersController, ProfilesController } from './users.controller';
import { PermissionsModule } from '../permissions/permissions.module';
import { MinioModule } from '../minio/minio.module';
@Module({
    imports: [PermissionsModule, MinioModule],
    controllers: [UsersController, ProfilesController],
    providers: [UsersService],
    exports: [UsersService],
})
export class UsersModule {}
