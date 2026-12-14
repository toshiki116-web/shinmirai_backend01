import { AnalyticsService } from './analytics.service';

const row = (date: string, useCount: number, siteId: string | null) => ({
  unitId: 'UNIT-1',
  targetDate: new Date(`${date}T00:00:00.000Z`),
  useCount,
  unit: { siteId },
});

function createService(
  rows: ReturnType<typeof row>[],
  sites: { siteId: string; siteName: string }[] = [],
) {
  const prisma = {
    dailyAnalytics: { findMany: jest.fn().mockResolvedValue(rows) },
    site: { findMany: jest.fn().mockResolvedValue(sites) },
  };
  return { service: new AnalyticsService(prisma as any), prisma };
}

describe('AnalyticsService getSummary', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-14T15:30:00.000Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('UTC 15:30（JST では翌日 0:30）でも to は JST の日付になる', async () => {
    const { service, prisma } = createService([]);
    const result = await service.getSummary();

    expect(result.to).toBe('2026-12-15');
    expect(result.from).toBe('2026-12-02');
    expect(prisma.dailyAnalytics.findMany.mock.calls[0][0].where.targetDate).toEqual({
      gte: new Date('2026-12-02T00:00:00.000Z'),
      lte: new Date('2026-12-15T00:00:00.000Z'),
    });
  });

  it('daily は14件・日付昇順・データの無い日は0', async () => {
    const { service } = createService([row('2026-12-10', 5, 'LOC-1')]);
    const { daily } = await service.getSummary();

    expect(daily).toHaveLength(14);
    expect(daily[0].date).toBe('2026-12-02');
    expect(daily[13].date).toBe('2026-12-15');
    expect(daily.find((d) => d.date === '2026-12-10')?.total).toBe(5);
    expect(daily.find((d) => d.date === '2026-12-11')?.total).toBe(0);
  });

  it('recentTotal は直近7日だけを合計する（8日前は入らない）', async () => {
    // to=12-15 なので直近7日は 12-09〜12-15、12-08 は8日前
    const { service } = createService([
      row('2026-12-15', 1, 'LOC-1'),
      row('2026-12-09', 2, 'LOC-1'),
      row('2026-12-08', 100, 'LOC-1'),
    ]);
    const result = await service.getSummary();

    expect(result.totalUse).toBe(103);
    expect(result.recentTotal).toBe(3);
  });

  it('拠点別は利用0の拠点も0で出し、siteId null の分は合計だけに入る', async () => {
    const { service } = createService(
      [row('2026-12-15', 4, 'LOC-1'), row('2026-12-15', 9, null)],
      [
        { siteId: 'LOC-1', siteName: 'A' },
        { siteId: 'LOC-2', siteName: 'B' },
      ],
    );
    const result = await service.getSummary();

    expect(result.totalUse).toBe(13);
    expect(result.sites).toEqual([
      { siteId: 'LOC-1', siteName: 'A', total: 4, recentTotal: 4 },
      { siteId: 'LOC-2', siteName: 'B', total: 0, recentTotal: 0 },
    ]);
  });

  it('拠点は recentTotal 降順、同値は siteId 昇順', async () => {
    const { service } = createService(
      [row('2026-12-15', 3, 'LOC-3'), row('2026-12-15', 3, 'LOC-1'), row('2026-12-15', 7, 'LOC-2')],
      [
        { siteId: 'LOC-3', siteName: 'C' },
        { siteId: 'LOC-1', siteName: 'A' },
        { siteId: 'LOC-2', siteName: 'B' },
      ],
    );
    const result = await service.getSummary();

    expect(result.sites.map((s) => s.siteId)).toEqual(['LOC-2', 'LOC-1', 'LOC-3']);
  });
});
