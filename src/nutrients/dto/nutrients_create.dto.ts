import { IsString, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class NutrientsCreateDto {
  @ApiProperty({ example: 'Белок' })
  @IsString()
  @IsNotEmpty({ message: 'Название не может быть пустым' })
  name: string;
}