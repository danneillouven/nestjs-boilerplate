import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer from 'nodemailer';
import { problem } from '../../common/filters/api-exception.filter';
@Injectable()
export class AuthMailerService implements OnModuleDestroy {
    private readonly transport: ReturnType<typeof nodemailer.createTransport>;
    constructor(private readonly config: ConfigService) {
        this.transport = nodemailer.createTransport({
            host: config.getOrThrow<string>('SMTP_HOST'),
            port: Number(config.get('SMTP_PORT')),
            secure: config.get('SMTP_SECURE') === 'true',
            ...(config.get('SMTP_USER')
                ? {
                      auth: {
                          user: config.get<string>('SMTP_USER'),
                          pass: config.get<string>('SMTP_PASSWORD'),
                      },
                  }
                : {}),
        });
    }
    onModuleDestroy() {
        this.transport.close();
    }
    verification(email: string, token: string) {
        return this.send(
            email,
            token,
            'AUTH_VERIFY_EMAIL_URL',
            'Verify your email',
        );
    }
    passwordReset(email: string, token: string) {
        return this.send(
            email,
            token,
            'AUTH_RESET_PASSWORD_URL',
            'Reset your password',
        );
    }
    private async send(
        email: string,
        token: string,
        key: string,
        subject: string,
    ) {
        const url = new URL(this.config.getOrThrow<string>(key));
        url.searchParams.set('token', token);
        try {
            await this.transport.sendMail({
                from: this.config.getOrThrow<string>('SMTP_FROM'),
                to: email,
                subject,
                text: `${subject}: ${url.toString()}`,
            });
        } catch {
            throw problem('service_unavailable');
        }
    }
}
