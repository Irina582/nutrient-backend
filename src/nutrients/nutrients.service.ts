import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not } from 'typeorm';
import { Nutrients } from './nutrients.entity';
import { NutrientsLike } from './nutrients_like.entity';
import { NutrientsMinioService } from './nutrients_minio.service';
import { NutrientsCreateDto } from './dto/nutrients_create.dto';
import { NutrientsPublishDto } from './dto/nutrients_publish.dto';
import { NutrientsFiltersDto } from './dto/nutrients_filters.dto';
import { NutrientsResponseDto } from './dto/nutrients_response.dto';
import { NutrientsPaginatedResponseDto } from './dto/nutrients_paginated_response.dto';
import { SessionService } from '../session/session.service';

@Injectable()
export class NutrientsService {
  private readonly FEED_BATCH_SIZE = 100;

  constructor(
    @InjectRepository(Nutrients)
    private nutrientsRepository: Repository<Nutrients>,
    @InjectRepository(NutrientsLike)
    private nutrientsLikeRepository: Repository<NutrientsLike>,
    private minioService: NutrientsMinioService,
    private sessionService: SessionService,
  ) {}

  async ensureSessionFeed(sessionId: string): Promise<void> {
    const exists = await this.sessionService.hasFeed(sessionId);
    if (!exists) {
      await this.generateSessionFeed(sessionId);
    }
  }

  async generateSessionFeed(sessionId: string): Promise<number[]> {
    const randomRows: Array<{ id: number }> = await this.nutrientsRepository
      .createQueryBuilder('n')
      .select('n.id', 'id')
      .where('n.status = :status', { status: 'опубликован' })
      .orderBy('RANDOM()')
      .limit(this.FEED_BATCH_SIZE)
      .getRawMany();

    const ids = randomRows.map((row) => Number(row.id));
    await this.sessionService.saveFeed(sessionId, ids);
    return ids;
  }

  async findAll(
    filters: NutrientsFiltersDto,
    userId: number | null,
    sessionId: string,
    host?: string,
  ): Promise<NutrientsPaginatedResponseDto> {
    // При загрузке приложения гарантируем, что лента из 100 карточек для этой сессии сформирована в Redis
    await this.ensureSessionFeed(sessionId);

    const page = filters.page && filters.page > 0 ? filters.page : 1;
    const limit = filters.limit && filters.limit > 0 ? filters.limit : 12;
    const offset = (page - 1) * limit;

    const qb = this.nutrientsRepository.createQueryBuilder('n');

    qb.where('n.status = :status', { status: 'опубликован' });

    if (filters.search) {
      qb.andWhere('n.name ILIKE :search', { search: `%${filters.search}%` });
    }

    if (filters.minNorm !== undefined) {
      qb.andWhere('n.dailyNorm >= :minNorm', { minNorm: filters.minNorm });
    }

    if (filters.maxNorm !== undefined) {
      qb.andWhere('n.dailyNorm <= :maxNorm', { maxNorm: filters.maxNorm });
    }

    const total = await qb.getCount();

    const nutrients = await qb
      .orderBy('n.id', 'ASC')
      .skip(offset)
      .take(limit)
      .getMany();

    const data = await Promise.all(
      nutrients.map((n_item) => this.toResponseDto(n_item, userId, host)),
    );

    return {
      total,
      page,
      limit,
      data,
    };
  }

  async findFeed(
    id: number | undefined,
    next: boolean,
    userId: number | null,
    sessionId: string,
    host?: string,
  ): Promise<NutrientsResponseDto> {
    await this.ensureSessionFeed(sessionId);
    const feedLength = await this.sessionService.getFeedLength(sessionId);

    if (feedLength === 0) {
      throw new NotFoundException();
    }

    let nutrient: Nutrients | null = null;

    if (!next && id !== undefined && !isNaN(id)) {
      // Переход с плитки на конкретную карточку или обновление текущей после лайка
      nutrient = await this.nutrientsRepository.findOne({
        where: { id, status: 'опубликован' },
      });

      const orderInFeed = await this.sessionService.getFeedOrderByNutrientId(sessionId, id);
      if (orderInFeed !== null) {
        await this.sessionService.setFeedPosition(sessionId, orderInFeed);
      }
    } else if (next) {
      let targetPos = await this.sessionService.getFeedPosition(sessionId);

      if (id !== undefined && !isNaN(id)) {
        // Пользователь нажал «Следующий»
        targetPos += 1;
        if (targetPos > feedLength) {
          // Просмотрены все 100 карточек -> формируем новые 100 случайных неповторяющихся карточек
          await this.generateSessionFeed(sessionId);
          targetPos = 1;
        } else {
          await this.sessionService.setFeedPosition(sessionId, targetPos);
        }
      }

      const targetNutrientId = await this.sessionService.getFeedItemByOrder(sessionId, targetPos);
      if (targetNutrientId !== null) {
        nutrient = await this.nutrientsRepository.findOne({
          where: { id: targetNutrientId, status: 'опубликован' },
        });
      }

      // Если карточка из кэша была удалена, перегенерируем ленту и берём 1-ю
      if (!nutrient) {
        const freshIds = await this.generateSessionFeed(sessionId);
        if (freshIds.length > 0) {
          nutrient = await this.nutrientsRepository.findOne({
            where: { id: freshIds[0], status: 'опубликован' },
          });
        }
      }
    }

    if (!nutrient) throw new NotFoundException();
    return this.toResponseDto(nutrient, userId, host);
  }

  async findDraft(userId: number, host?: string): Promise<NutrientsResponseDto | null> {
    const draft = await this.nutrientsRepository.findOne({
      where: { status: 'черновик', creatorId: userId },
    });
    return draft ? this.toResponseDto(draft, userId, host) : null;
  }

  async createDraft(
    dto: NutrientsCreateDto,
    files: { image?: Express.Multer.File[]; video?: Express.Multer.File[] },
    userId: number,
    host?: string,
  ): Promise<NutrientsResponseDto> {
    const existingDraft = await this.nutrientsRepository.findOne({
      where: { status: 'черновик', creatorId: userId },
    });
    if (existingDraft) {
      throw new BadRequestException();
    }

    let imageKey = '';
    let videoKey = '';

    if (files.image?.[0]) {
      imageKey = await this.minioService.uploadFile(
        files.image[0].buffer,
        files.image[0].originalname,
        files.image[0].mimetype,
      );
    }
    if (files.video?.[0]) {
      videoKey = await this.minioService.uploadFile(
        files.video[0].buffer,
        files.video[0].originalname,
        files.video[0].mimetype,
      );
    }

    const nutrient = this.nutrientsRepository.create({
      ...dto,
      status: 'черновик',
      creatorId: userId,
      imageKey,
      videoKey,
    });

    await this.nutrientsRepository.save(nutrient);
    return this.toResponseDto(nutrient, userId, host);
  }

  async publish(
    id: number,
    dto: NutrientsPublishDto,
    userId: number,
    host?: string,
  ): Promise<NutrientsResponseDto> {
    const nutrient = await this.nutrientsRepository.findOne({
      where: { id, status: 'черновик', creatorId: userId },
    });
    if (!nutrient) throw new NotFoundException();

    nutrient.dailyNorm = dto.dailyNorm;
    nutrient.unit = dto.unit;
    if (dto.description !== undefined) nutrient.description = dto.description;
    nutrient.status = 'опубликован';
    nutrient.formedAt = new Date();

    await this.nutrientsRepository.save(nutrient);
    return this.toResponseDto(nutrient, userId, host);
  }

  async softDelete(id: number, userId: number): Promise<void> {
    const nutrient = await this.nutrientsRepository.findOne({
      where: { id, creatorId: userId, status: Not('удален') },
    });
    if (!nutrient) throw new NotFoundException();

    nutrient.status = 'удален';
    await this.nutrientsRepository.save(nutrient);
  }

  async toggleLike(nutrientId: number, value: number, userId: number): Promise<void> {
    const nutrient = await this.nutrientsRepository.findOne({
      where: { id: nutrientId, status: 'опубликован' },
    });
    if (!nutrient) throw new NotFoundException();

    if (value === 1) {
      const existingLike = await this.nutrientsLikeRepository.findOne({
        where: { userId, nutrientId },
      });
      if (!existingLike) {
        const like = this.nutrientsLikeRepository.create({ userId, nutrientId });
        await this.nutrientsLikeRepository.save(like);
      }
    } else if (value === 0) {
      await this.nutrientsLikeRepository.delete({ userId, nutrientId });
    } else {
      throw new BadRequestException();
    }
  }

  private async toResponseDto(
    nutrient: Nutrients,
    userId: number | null,
    host?: string,
  ): Promise<NutrientsResponseDto> {
    const imageUrl = await this.minioService.getSignedUrl(nutrient.imageKey, host);
    const videoUrl = await this.minioService.getSignedUrl(nutrient.videoKey, host);

    const likesCount = await this.nutrientsLikeRepository.count({
      where: { nutrientId: nutrient.id },
    });

    let isLiked: 0 | 1 = 0;
    if (userId) {
      const existingLike = await this.nutrientsLikeRepository.findOne({
        where: { userId, nutrientId: nutrient.id },
      });
      isLiked = existingLike ? 1 : 0;
    }

    return {
      id: nutrient.id,
      name: nutrient.name,
      description: nutrient.description,
      descriptionEn: nutrient.descriptionEn,
      dailyNorm: nutrient.dailyNorm ?? 0,
      unit: nutrient.unit ?? '',
      imageKey: imageUrl || nutrient.imageKey,
      videoKey: videoUrl || nutrient.videoKey,
      likesCount,
      isLiked,
      isCreator: userId === nutrient.creatorId ? 1 : 0,
      createdAt: nutrient.createdAt,
      formedAt: nutrient.formedAt,
      creatorId: nutrient.creatorId,
    };
  }
}