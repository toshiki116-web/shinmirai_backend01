import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { AnalyticsService } from './analytics.service';

@ApiTags('利用統計')
@ApiBearerAuth()
@Controller('admin/analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get()
  @ApiOperation({ summary: '利用統計取得', description: 'JST基準の直近14日間の日別利用回数・直近7日合計・拠点別集計' })
  @ApiResponse({ status: 200, description: '利用統計' })
  getSummary() {
    return this.analyticsService.getSummary();
  }
}
