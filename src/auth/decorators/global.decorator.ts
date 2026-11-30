import { SetMetadata } from '@nestjs/common';

export const IS_GLOBAL_KEY = 'isGlobal';
export const Global = () => SetMetadata(IS_GLOBAL_KEY, true);
