import { StructuredLogger } from './common/observability/structured-logger';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { configureApplication } from './configure-application';
async function bootstrap() {
    const app = await NestFactory.create(AppModule, {
        bufferLogs: true,
        bodyParser: false,
    });
    app.useLogger(
        new StructuredLogger(app.get(ConfigService).get<string>('LOG_LEVEL')),
    );
    configureApplication(app);
    app.enableShutdownHooks();
    const config = app.get(ConfigService);
    await app.listen(
        Number(config.get('PORT')),
        config.get<string>('HOST') ?? '127.0.0.1',
    );
}
void bootstrap().catch(() => {
    console.error(
        'Server startup failed; check configuration and dependency connectivity',
    );
    process.exitCode = 1;
});
