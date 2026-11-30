import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Global } from '../auth/decorators/global.decorator';
import { problem } from '../common/filters/api-exception.filter';
import { parseActivityQuery } from './activity-query';
import { ActivityService } from './activity.service';

@Controller('activity')
export class ActivityController {
    constructor(private readonly activity: ActivityService) {}
    @Global() @Get() list(
        @Req() request: Request,
        @Query() raw: Record<string, unknown>,
    ) {
        const actor = (request as Request & { user: { id: string } }).user.id;
        let query: ReturnType<typeof parseActivityQuery>;
        try {
            query = parseActivityQuery(raw);
        } catch {
            throw problem('validation_failed');
        }
        return this.activity.list(actor, query);
    }
}
