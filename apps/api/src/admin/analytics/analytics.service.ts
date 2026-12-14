import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export const ANALYTICS_DAYS = 14;
export const RECENT_DAYS = 7;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD を日数ぶんずらした YYYY-MM-DD を返す（UTC計算のみ） */
function shiftDate(date: string, days: number): string {
  return new Date(new Date(`${date}T00:00:00.000Z`).getTime() + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary() {
    // 本番はUTC動作のため、ローカル時刻APIは使わずJSTの日付を算出する
    const to = new Date(Date.now() + JST_OFFSET_MS).toISOString().slice(0, 10);
    const from = shiftDate(to, -(ANALYTICS_DAYS - 1));
    const recentFrom = shiftDate(to, -(RECENT_DAYS - 1));

    const [rows, sites] = await Promise.all([
      this.prisma.dailyAnalytics.findMany({
        where: {
          targetDate: {
            gte: new Date(`${from}T00:00:00.000Z`),
            lte: new Date(`${to}T00:00:00.000Z`),
          },
        },
        select: {
          unitId: true,
          targetDate: true,
          useCount: true,
          unit: { select: { siteId: true } },
        },
      }),
      this.prisma.site.findMany({
        where: { status: { not: 'deleted' } },
        select: { siteId: true, siteName: true },
      }),
    ]);

    const dailyTotals = new Map<string, number>();
    for (let i = 0; i < ANALYTICS_DAYS; i++) {
      dailyTotals.set(shiftDate(from, i), 0);
    }
    const siteTotals = new Map(
      sites.map((site) => [site.siteId, { total: 0, recentTotal: 0 }]),
    );

    let totalUse = 0;
    let recentTotal = 0;
    for (const row of rows) {
      const date = row.targetDate.toISOString().slice(0, 10);
      const isRecent = date >= recentFrom;
      dailyTotals.set(date, (dailyTotals.get(date) ?? 0) + row.useCount);
      totalUse += row.useCount;
      if (isRecent) recentTotal += row.useCount;

      // 拠点未割当・削除済み拠点の筐体は拠点別に出さない（合計には含める）
      const siteTotal = row.unit.siteId ? siteTotals.get(row.unit.siteId) : undefined;
      if (siteTotal) {
        siteTotal.total += row.useCount;
        if (isRecent) siteTotal.recentTotal += row.useCount;
      }
    }

    return {
      from,
      to,
      daily: [...dailyTotals.entries()].map(([date, total]) => ({ date, total })),
      totalUse,
      recentTotal,
      sites: sites
        .map((site) => ({ ...site, ...siteTotals.get(site.siteId)! }))
        .sort(
          (a, b) =>
            b.recentTotal - a.recentTotal || (a.siteId < b.siteId ? -1 : a.siteId > b.siteId ? 1 : 0),
        ),
    };
  }
}
