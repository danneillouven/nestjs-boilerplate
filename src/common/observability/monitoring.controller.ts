import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Global } from '../../auth/decorators/global.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../core/redis.service';
import { PermissionsService } from '../../permissions/permissions.service';
import { problem } from '../filters/api-exception.filter';
import {
    HttpMetrics,
    checkReadiness,
    availabilityMetrics,
} from './http-metrics';
@Controller()
export class MonitoringController {
    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly permissions: PermissionsService,
        private readonly metrics: HttpMetrics,
    ) {}
    private health() {
        return checkReadiness({
            database: () => this.prisma.$queryRaw`SELECT 1`,
            redis: () => this.redis.client.ping(),
        });
    }
    private async admin(request: Request) {
        const id = (request as Request & { user: { id: string } }).user.id;
        if (!(await this.permissions.context(id)).isAdmin)
            throw problem('admin_required');
    }
    @Global() @Get('monitoring/health') async detailed(
        @Req() request: Request,
        @Res() response: Response,
    ) {
        await this.admin(request);
        const health = await this.health();
        response.status(health.ready ? 200 : 503).json(health);
    }
    @Global() @Get('monitoring/metrics') async render(
        @Req() request: Request,
        @Res() response: Response,
    ) {
        await this.admin(request);
        const health = await this.health();
        response
            .type('text/plain; version=0.0.4')
            .send(
                this.metrics.render() +
                    availabilityMetrics(health.dependencies),
            );
    }
}
