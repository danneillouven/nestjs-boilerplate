import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { problem } from '../common/filters/api-exception.filter';
@Injectable()
export class MinioService {
    private readonly client: S3Client;
    private readonly publicClient: S3Client;
    private readonly bucket: string;
    constructor(config: ConfigService) {
        const endpoint = config.getOrThrow<string>('MINIO_ENDPOINT');
        const options = {
            region: config.get<string>('MINIO_REGION') ?? 'us-east-1',
            forcePathStyle: true,
            credentials: {
                accessKeyId: config.getOrThrow<string>('MINIO_ACCESS_KEY'),
                secretAccessKey: config.getOrThrow<string>('MINIO_SECRET_KEY'),
            },
        };
        this.client = new S3Client({ ...options, endpoint });
        this.publicClient = new S3Client({
            ...options,
            endpoint: config.get<string>('MINIO_PUBLIC_ENDPOINT') ?? endpoint,
        });
        this.bucket = config.getOrThrow<string>('MINIO_PROFILE_PICTURE_BUCKET');
    }
    async uploadFile(input: {
        file: Uint8Array;
        filename: string;
        contentType: string;
        metadata: Record<string, string>;
    }) {
        try {
            await this.client.send(
                new PutObjectCommand({
                    Bucket: this.bucket,
                    Key: input.filename,
                    Body: input.file,
                    ContentType: input.contentType,
                    Metadata: input.metadata,
                }),
            );
        } catch {
            throw problem('service_unavailable');
        }
    }
    async getSignedProfileUrl(input: { filename: string }) {
        return getSignedUrl(
            this.publicClient,
            new GetObjectCommand({ Bucket: this.bucket, Key: input.filename }),
            { expiresIn: 3600 },
        );
    }
    async deleteFile(filename: string) {
        await this.client.send(
            new DeleteObjectCommand({ Bucket: this.bucket, Key: filename }),
        );
    }
}
