/// <reference types="node" />
import 'dotenv/config';
import { DataSource } from 'typeorm';
import { Nutrients, NutrientStatus } from '../src/nutrients/nutrients.entity';
import { NutrientsUser } from '../src/nutrients_user/nutrients_user.entity';
import { NutrientsLike } from '../src/nutrients/nutrients_like.entity';

const NUTRIENT_BASE_NAMES = [
  'Витамин A',
  'Витамин B1',
  'Витамин B2',
  'Витамин B6',
  'Витамин B12',
  'Витамин D3',
  'Витамин E',
  'Витамин K2',
  'Магний',
  'Цинк',
  'Селен',
  'Йод',
  'Калий',
  'Фосфор',
  'Медь',
  'Марганец',
  'Хром',
  'Лютеин',
  'Коэнзим Q10',
  'Таурин',
];

const UNITS = ['мг', 'мкг', 'г'];

const DESCRIPTIONS = [
  'Участвует в энергетическом обмене и поддерживает нормальную работу нервной системы.',
  'Необходим для синтеза ферментов, антиоксидантной защиты клеток и укрепления иммунитета.',
  'Регулирует водно-солевой баланс, работу мышц и передачу нервных импульсов.',
  'Поддерживает здоровье кожи, костной ткани и сердечно-сосудистой системы.',
];

async function seed() {
  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5434', 10),
    username: process.env.DB_USERNAME || 'nutrient_user',
    password: process.env.DB_PASSWORD || 'nutrient_password',
    database: process.env.DB_DATABASE || 'nutrient_db',
    entities: [NutrientsUser, Nutrients, NutrientsLike],
    synchronize: false,
  });

  await dataSource.initialize();
  console.log('Подключение к PostgreSQL установлено.');

  const users = await dataSource.getRepository(NutrientsUser).find({ select: { id: true } });
  if (users.length === 0) {
    throw new Error('В таблице users нет пользователей. Сначала создайте хотя бы одного пользователя.');
  }
  const userIds = users.map((u) => u.id);

  const totalToInsert = 100500;
  const batchSize = 500;
  const now = Date.now();

  console.log(`Начинаем генерацию ${totalToInsert} записей в таблицу nutrients...`);

  for (let offset = 0; offset < totalToInsert; offset += batchSize) {
    const batch: Partial<Nutrients>[] = [];

    for (let i = 0; i < batchSize && offset + i < totalToInsert; i++) {
      const index = offset + i + 1;
      const baseName = NUTRIENT_BASE_NAMES[index % NUTRIENT_BASE_NAMES.length];
      const unit = UNITS[index % UNITS.length];
      const description = DESCRIPTIONS[index % DESCRIPTIONS.length];
      const creatorId = userIds[index % userIds.length];

      // Значения dailyNorm от 1 до 150 с шагом 0.5 для проверки фильтра и B-tree индекса
      const dailyNorm = Math.round((1 + Math.random() * 149) * 2) / 2;

      // 95% опубликованных записей, 5% удалённых
      const status: NutrientStatus = index % 20 === 0 ? 'удален' : 'опубликован';

      const createdAt = new Date(now - Math.floor(Math.random() * 90 * 24 * 3600 * 1000));
      const formedAt = status === 'опубликован' ? new Date(createdAt.getTime() + 3600 * 1000) : null;

      batch.push({
        name: `${baseName} #${index}`,
        dailyNorm,
        unit,
        description,
        descriptionEn: null,
        status,
        imageKey: '',
        videoKey: '',
        createdAt,
        formedAt,
        creatorId,
      });
    }

    await dataSource
      .createQueryBuilder()
      .insert()
      .into(Nutrients)
      .values(batch)
      .execute();

    if ((offset + batchSize) % 10000 === 0 || offset + batchSize >= totalToInsert) {
      console.log(`Вставлено: ${Math.min(offset + batchSize, totalToInsert)} / ${totalToInsert}`);
    }
  }

  console.log('Обновляем статистику планировщика (ANALYZE nutrients)...');
  await dataSource.query('ANALYZE nutrients;');

  const countResult = await dataSource.query('SELECT COUNT(*) AS cnt FROM nutrients;');
  console.log(`Готово! Всего записей в таблице nutrients: ${countResult[0].cnt}`);

  await dataSource.destroy();
}

seed().catch((err) => {
  console.error('Ошибка при заполнении БД:', err);
  process.exit(1);
});