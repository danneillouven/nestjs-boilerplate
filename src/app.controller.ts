import { Controller, Get } from '@nestjs/common';
import { Public } from './auth/decorators/public.decorator';
@Controller('sample')
export class AppController {
    @Public() @Get() getSample() {
        return { message: 'Sample endpoint' };
    }
}
