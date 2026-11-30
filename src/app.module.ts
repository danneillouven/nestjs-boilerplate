import { ActivityService } from './activity/activity.service';
import { ActivityController } from './activity/activity.controller';
import { HttpMetrics } from './common/observability/http-metrics';
import { MonitoringController } from './common/observability/monitoring.controller';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { PermissionsModule } from './permissions/permissions.module';
import { PrismaModule } from './prisma/prisma.module';
import { CoreModule } from './core/core.module';
import { AppController } from './app.controller';
import { ApiExceptionFilter } from './common/filters/api-exception.filter';
import { ApiKeyGuard } from './auth/guards/api-key.guard';
import { PassportJwtAuthGuard } from './auth/guards/passport-jwt.guard';
import { PermissionsGuard } from './auth/guards/permissions.guard';
import { validateEnvironment } from './common/config/environment';
@Module({
    imports: [
        ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
        PrismaModule,
        CoreModule,
        UsersModule,
        PermissionsModule,
        AuthModule,
    ],
    controllers: [AppController, MonitoringController, ActivityController],
    providers: [
        ActivityService,
        HttpMetrics,
        { provide: APP_GUARD, useClass: ApiKeyGuard },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
        { provide: APP_GUARD, useExisting: PassportJwtAuthGuard },
        { provide: APP_GUARD, useExisting: PermissionsGuard },
    ],
})
export class AppModule {}
