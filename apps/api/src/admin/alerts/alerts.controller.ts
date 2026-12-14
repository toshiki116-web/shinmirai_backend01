import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { AlertsService } from './alerts.service';
import { AlertQueryDto } from './dto/alert-query.dto';

@ApiTags('アラート')
@ApiBearerAuth()
@Controller('admin/alerts')
export class AlertsController {
  constructor(private readonly alertsService: AlertsService) {}

  @Get()
  @ApiOperation({ summary: 'アラート一覧取得', description: '全筐体のアラートを発生日時の新しい順に返却（削除済み筐体は除く）' })
  @ApiResponse({ status: 200, description: 'アラート一覧・level別件数' })
  findAll(@Query() query: AlertQueryDto) {
    return this.alertsService.findAll(query);
  }
}
