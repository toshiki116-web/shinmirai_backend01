import { isSwaggerEnabled, resolveCorsOrigin } from './bootstrap-options';

describe('isSwaggerEnabled', () => {
  it('production では無効', () => {
    expect(isSwaggerEnabled({ NODE_ENV: 'production' })).toBe(false);
  });
  it('development では有効', () => {
    expect(isSwaggerEnabled({ NODE_ENV: 'development' })).toBe(true);
  });
  it('NODE_ENV 未設定では有効', () => {
    expect(isSwaggerEnabled({})).toBe(true);
  });
});

describe('resolveCorsOrigin', () => {
  it('本番 × 有効な値 → その文字列', () => {
    expect(
      resolveCorsOrigin({ NODE_ENV: 'production', CORS_ORIGIN: 'https://fhwm.jp' }),
    ).toBe('https://fhwm.jp');
  });
  it('本番 × 未設定 → throw', () => {
    expect(() => resolveCorsOrigin({ NODE_ENV: 'production' })).toThrow(
      'CORS_ORIGIN が未設定です（本番では必須）',
    );
  });
  it('本番 × 空文字 → throw', () => {
    expect(() =>
      resolveCorsOrigin({ NODE_ENV: 'production', CORS_ORIGIN: '' }),
    ).toThrow('CORS_ORIGIN が未設定です（本番では必須）');
  });
  it('本番 × 空白のみ → throw', () => {
    expect(() =>
      resolveCorsOrigin({ NODE_ENV: 'production', CORS_ORIGIN: '   ' }),
    ).toThrow('CORS_ORIGIN が未設定です（本番では必須）');
  });
  it('本番 × * → throw', () => {
    expect(() =>
      resolveCorsOrigin({ NODE_ENV: 'production', CORS_ORIGIN: '*' }),
    ).toThrow('本番で CORS_ORIGIN に * は指定できません');
  });
  it('本番以外 × 有効な値 → その文字列', () => {
    expect(
      resolveCorsOrigin({ NODE_ENV: 'development', CORS_ORIGIN: 'http://localhost:3001' }),
    ).toBe('http://localhost:3001');
  });
  it('本番以外 × 未設定 → true', () => {
    expect(resolveCorsOrigin({ NODE_ENV: 'development' })).toBe(true);
    expect(resolveCorsOrigin({})).toBe(true);
  });
  it('本番以外 × 空文字 → true', () => {
    expect(resolveCorsOrigin({ NODE_ENV: 'development', CORS_ORIGIN: '' })).toBe(true);
  });
  it('本番以外 × * → *', () => {
    expect(resolveCorsOrigin({ NODE_ENV: 'development', CORS_ORIGIN: '*' })).toBe('*');
  });
  it('前後の空白は除いて返す', () => {
    expect(
      resolveCorsOrigin({ NODE_ENV: 'production', CORS_ORIGIN: ' https://fhwm.jp ' }),
    ).toBe('https://fhwm.jp');
  });
});
