import { ApiProperty } from '@nestjs/swagger';
import { NutrientsResponseDto } from './nutrients_response.dto';

export class NutrientsPaginatedResponseDto {
  @ApiProperty({ example: 100506 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 12 })
  limit: number;

  @ApiProperty({ type: [NutrientsResponseDto] })
  data: NutrientsResponseDto[];
}