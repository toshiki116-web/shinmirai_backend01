import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertQueryDto } from './dto/alert-query.dto';

// フロントの ALERT_LEVELS と同じ定義。変更するときは両方揃える
export const ALERT_LEVELS = ['info', 'warning', 'error', 'critical'] as const;

@Injectable()
export class AlertsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: AlertQueryDto) {
    // 削除済み筐体のアラートは詳細ページが404になるため返さない
    const baseWhere: Prisma.DeviceAlertWhereInput = {
      unit: { status: { not: 'deleted' } },
    };

    if (query.keyword) {
      baseWhere.OR = [
        { alertType: { contains: query.keyword, mode: 'insensitive' } },
        { detail: { contains: query.keyword, mode: 'insensitive' } },
        { unitId: { contains: query.keyword, mode: 'insensitive' } },
        { unit: { unitName: { contains: query.keyword, mode: 'insensitive' } } },
      ];
    }

    const [items, grouped] = await Promise.all([
      this.prisma.deviceAlert.findMany({
        where: baseWhere,
        skip: query.skip,
        take: query.limit,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        include: {
          unit: {
            select: {
              unitId: true,
              unitName: true,
              site: { select: { siteId: true, siteName: true } },
            },
          },
        },
      }),
      this.prisma.deviceAlert.groupBy({
        by: ['level'],
        where: baseWhere,
        _count: { _all: true },
      }),
    ]);

    // total と levelCounts を同じ groupBy 結果から作り、受信中でも食い違わないようにする
    const levelCounts = { info: 0, warning: 0, error: 0, critical: 0 };
    let total = 0;
    for (const group of grouped) {
      total += group._count._all;
      if ((ALERT_LEVELS as readonly string[]).includes(group.level)) {
        levelCounts[group.level as keyof typeof levelCounts] = group._count._all;
      }
    }

    return { items, total, page: query.page, limit: query.limit, levelCounts };
  }
}
