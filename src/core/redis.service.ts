import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from 'redis';
import { problem } from '../common/filters/api-exception.filter';
@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
    readonly client: ReturnType<typeof createClient>;
    constructor(config: ConfigService) {
        this.client = createClient({
            url: config.getOrThrow<string>('REDIS_URL'),
            disableOfflineQueue: true,
            socket: { reconnectStrategy: false, connectTimeout: 5000 },
        });
        this.client.on('error', () => {});
    }
    async onModuleInit() {
        await this.client.connect();
    }
    async onModuleDestroy() {
        if (this.client.isOpen) this.client.destroy();
    }
    async get(key: string) {
        try {
            return await this.client.get(key);
        } catch {
            throw problem('service_unavailable');
        }
    }
    async set(key: string, value: string, ttl: number) {
        try {
            await this.client.set(key, value, { EX: ttl });
        } catch {
            throw problem('service_unavailable');
        }
    }
    async rotate(key: string, oldId: string, newId: string, ttl: number) {
        try {
            return (
                Number(
                    await this.client.eval(
                        "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]); return 1 end; return 0",
                        { keys: [key], arguments: [oldId, newId, String(ttl)] },
                    ),
                ) === 1
            );
        } catch {
            throw problem('service_unavailable');
        }
    }
    async revoke(key: string, tokenId: string) {
        try {
            return (
                Number(
                    await this.client.eval(
                        "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end; return 0",
                        { keys: [key], arguments: [tokenId] },
                    ),
                ) === 1
            );
        } catch {
            throw problem('service_unavailable');
        }
    }
    async limit(key: string, limit: number, seconds: number) {
        try {
            const result = (await this.client.eval(
                "local n=redis.call('INCR', KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return {n,redis.call('TTL',KEYS[1])}",
                { keys: [key], arguments: [String(seconds)] },
            )) as number[];
            if (Number(result[0]) > limit)
                throw problem('rate_limited', {
                    retryAfter: Math.max(1, Number(result[1])),
                    detail: 'Too many requests. Try again later.',
                });
        } catch (error) {
            if (error instanceof Error && error.name === 'HttpException')
                throw error;
            throw problem('service_unavailable');
        }
    }
}
