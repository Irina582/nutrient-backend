import { Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class SessionService {
  private readonly redis: Redis;

  constructor(private configService: ConfigService) {
    this.redis = new Redis({
      host: this.configService.get('REDIS_HOST', 'localhost'),
      port: parseInt(this.configService.get('REDIS_PORT', '6379'), 10),
    });
    this.redis.on('error', (err) => {
      console.error('Redis SessionStore error:', err);
    });
  }

  async create(sessionId: string, userId: number, ttlSec: number = 3600): Promise<void> {
    await this.redis.setex(`session:${sessionId}`, ttlSec, String(userId));
  }

  async getUserId(sessionId: string): Promise<number | null> {
    const userIdStr = await this.redis.get(`session:${sessionId}`);
    return userIdStr ? parseInt(userIdStr, 10) : null;
  }

  async destroy(sessionId: string): Promise<void> {
    await this.redis.del(`session:${sessionId}`);
    await this.redis.del(`feed:${sessionId}`);
    await this.redis.del(`feed_pos:${sessionId}`);
  }

  async exists(sessionId: string): Promise<boolean> {
    const exists = await this.redis.exists(`session:${sessionId}`);
    return exists === 1;
  }

  // --- Методы для ленты из 100 неповторяющихся карточек в Redis ---

  async hasFeed(sessionId: string): Promise<boolean> {
    const count = await this.redis.hlen(`feed:${sessionId}`);
    return count > 0;
  }

  async saveFeed(sessionId: string, nutrientIds: number[], ttlSec: number = 3600): Promise<void> {
    const feedKey = `feed:${sessionId}`;
    const posKey = `feed_pos:${sessionId}`;

    const pipeline = this.redis.pipeline();
    pipeline.del(feedKey);

    if (nutrientIds.length > 0) {
      const hashEntries: Record<string, string> = {};
      nutrientIds.forEach((id, idx) => {
        // Порядковые номера от 1 до 100
        hashEntries[String(idx + 1)] = String(id);
      });
      pipeline.hset(feedKey, hashEntries);
      pipeline.expire(feedKey, ttlSec);
    }

    pipeline.setex(posKey, ttlSec, '1');
    await pipeline.exec();
  }

  async getFeedLength(sessionId: string): Promise<number> {
    return this.redis.hlen(`feed:${sessionId}`);
  }

  async getFeedItemByOrder(sessionId: string, order: number): Promise<number | null> {
    const val = await this.redis.hget(`feed:${sessionId}`, String(order));
    return val ? parseInt(val, 10) : null;
  }

  async getFeedOrderByNutrientId(sessionId: string, nutrientId: number): Promise<number | null> {
    const all = await this.redis.hgetall(`feed:${sessionId}`);
    for (const [orderStr, idStr] of Object.entries(all)) {
      if (parseInt(idStr, 10) === nutrientId) {
        return parseInt(orderStr, 10);
      }
    }
    return null;
  }

  async getFeedPosition(sessionId: string): Promise<number> {
    const posStr = await this.redis.get(`feed_pos:${sessionId}`);
    return posStr ? parseInt(posStr, 10) : 1;
  }

  async setFeedPosition(sessionId: string, pos: number, ttlSec: number = 3600): Promise<void> {
    await this.redis.setex(`feed_pos:${sessionId}`, ttlSec, String(pos));
    await this.redis.expire(`feed:${sessionId}`, ttlSec);
  }
}