import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Minio from 'minio';

@Injectable()
export class NutrientsMinioService {
  private minioClient: Minio.Client;
  private signingClients = new Map<string, Minio.Client>();
  private bucketName: string;
  private defaultEndpoint: string;
  private minioPort: number;
  private useSSL: boolean;
  private accessKey: string;
  private secretKey: string;

  constructor(private configService: ConfigService) {
    this.bucketName = this.configService.get<string>('MINIO_BUCKET', 'media');
    this.defaultEndpoint = this.configService.get<string>('MINIO_ENDPOINT', 'localhost');
    this.minioPort = parseInt(this.configService.get<string>('MINIO_PORT', '9000'), 10);
    this.useSSL = this.configService.get<string>('MINIO_USE_SSL', 'false') === 'true';
    this.accessKey = this.configService.get<string>('MINIO_ACCESS_KEY', 'root');
    this.secretKey = this.configService.get<string>('MINIO_SECRET_KEY', 'rootpassword');

    this.minioClient = new Minio.Client({
      endPoint: this.defaultEndpoint,
      port: this.minioPort,
      useSSL: this.useSSL,
      accessKey: this.accessKey,
      secretKey: this.secretKey,
      region: 'us-east-1',
    });

    this.signingClients.set(this.defaultEndpoint, this.minioClient);
    this.initializeBucket();
  }

  private getClientForHost(host?: string): Minio.Client {
    const targetHost = host || this.defaultEndpoint;
    let client = this.signingClients.get(targetHost);
    if (!client) {
      client = new Minio.Client({
        endPoint: targetHost,
        port: this.minioPort,
        useSSL: this.useSSL,
        accessKey: this.accessKey,
        secretKey: this.secretKey,
        region: 'us-east-1',
      });
      this.signingClients.set(targetHost, client);
    }
    return client;
  }

  private async initializeBucket() {
    try {
      const exists = await this.minioClient.bucketExists(this.bucketName);
      if (!exists) {
        await this.minioClient.makeBucket(this.bucketName, 'us-east-1');
        console.log(`Бакет "${this.bucketName}" создан`);
      }
    } catch (error) {
      console.error('Ошибка MinIO:', (error as Error).message);
    }
  }

  async uploadFile(file: Buffer, originalName: string, mimeType: string): Promise<string> {
    const extension = originalName.split('.').pop();
    const fileName = `${Date.now()}-${Math.random().toString(36).substring(2)}.${extension}`;

    await this.minioClient.putObject(
      this.bucketName,
      fileName,
      file,
      file.length,
      { 'Content-Type': mimeType },
    );

    return fileName;
  }

  async getSignedUrl(fileName: string | null, host?: string): Promise<string | null> {
    if (!fileName || fileName === '') return null;
    const expiresIn = 7 * 24 * 60 * 60;
    try {
      const client = this.getClientForHost(host);
      return await client.presignedGetObject(this.bucketName, fileName, expiresIn);
    } catch (error) {
      console.error('Ошибка генерации ссылки:', (error as Error).message);
      return null;
    }
  }

  async deleteFile(fileName: string): Promise<void> {
    if (!fileName || fileName === '') return;
    try {
      await this.minioClient.removeObject(this.bucketName, fileName);
    } catch (error) {
      console.error('Ошибка удаления файла:', (error as Error).message);
      throw new InternalServerErrorException();
    }
  }
}