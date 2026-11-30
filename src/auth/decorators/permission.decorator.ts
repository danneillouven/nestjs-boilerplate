import { SetMetadata } from '@nestjs/common';

export const PERMISSION_KEY = 'permission';

export const Permission = (
    permission: string,
    route?: string,
    method?: string,
) => SetMetadata(PERMISSION_KEY, { permission, route, method });
