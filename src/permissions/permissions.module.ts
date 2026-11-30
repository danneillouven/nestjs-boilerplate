import { CoreModule } from '../core/core.module';
import { MetadataScanner } from '@nestjs/core/metadata-scanner';
import { Module } from '@nestjs/common';
import { PermissionsController } from './permissions.controller';
import { PermissionsService } from './permissions.service';
@Module({
    imports: [CoreModule],
    controllers: [PermissionsController],
    providers: [PermissionsService, MetadataScanner],
    exports: [PermissionsService],
})
export class PermissionsModule {}
