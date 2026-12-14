import { AlertsService } from './alerts.service';

function createService(grouped: { level: string; _count: { _all: number } }[] = []) {
  const prisma = {
    deviceAlert: {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue(grouped),
      count: jest.fn(),
    },
  };
  return { service: new AlertsService(prisma as any), prisma };
}

const query = (extra: object = {}) => ({ page: 1, limit: 20, skip: 0, ...extra }) as any;

describe('AlertsService findAll', () => {
  it('削除済み筐体を除外し、count は呼ばない', async () => {
    const { service, prisma } = createService();
    await service.findAll(query());

    const expected = { unit: { status: { not: 'deleted' } } };
    expect(prisma.deviceAlert.findMany.mock.calls[0][0].where).toEqual(expected);
    expect(prisma.deviceAlert.groupBy.mock.calls[0][0].where).toEqual(expected);
    expect(prisma.deviceAlert.count).not.toHaveBeenCalled();
  });

  it('keyword 指定時は4項目の OR（大文字小文字無視）になる', async () => {
    const { service, prisma } = createService();
    await service.findAll(query({ keyword: 'power' }));

    const insensitive = { contains: 'power', mode: 'insensitive' };
    expect(prisma.deviceAlert.findMany.mock.calls[0][0].where.OR).toEqual([
      { alertType: insensitive },
      { detail: insensitive },
      { unitId: insensitive },
      { unit: { unitName: insensitive } },
    ]);
  });

  it('levelCounts は既知4値を0埋めし、total は未知 level も含めた合計', async () => {
    const { service } = createService([
      { level: 'error', _count: { _all: 2 } },
      { level: 'fatal', _count: { _all: 1 } },
    ]);
    const result = await service.findAll(query());

    expect(result.total).toBe(3);
    expect(result.levelCounts).toEqual({ info: 0, warning: 0, error: 2, critical: 0 });
  });

  it('occurredAt desc, id desc で並べる', async () => {
    const { service, prisma } = createService();
    await service.findAll(query());

    expect(prisma.deviceAlert.findMany.mock.calls[0][0].orderBy).toEqual([
      { occurredAt: 'desc' },
      { id: 'desc' },
    ]);
  });
});
