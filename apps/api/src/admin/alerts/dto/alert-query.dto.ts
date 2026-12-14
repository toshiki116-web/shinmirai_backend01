import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class AlertQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'アラート種別・詳細・筐体ID・筐体名でキーワード検索' })
  @IsOptional()
  @IsString()
  keyword?: string;
}
