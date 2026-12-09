import { ApiProperty } from '@nestjs/swagger';

export class NutrientsResponseDto {
  @ApiProperty()
  id: number;

  @ApiProperty()
  name: string;

  @ApiProperty({ nullable: true })
  description: string | null;

  @ApiProperty({ nullable: true })
  descriptionEn: string | null;

  @ApiProperty()
  dailyNorm: number;

  @ApiProperty()
  unit: string;

  @ApiProperty()
  imageKey: string;

  @ApiProperty()
  videoKey: string;

  @ApiProperty()
  likesCount: number;

  @ApiProperty({ enum: [0, 1] })
  isLiked: 0 | 1;

  @ApiProperty({ enum: [0, 1] })
  isCreator: 0 | 1;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ nullable: true })
  formedAt: Date | null;

  @ApiProperty()
  creatorId: number;
}