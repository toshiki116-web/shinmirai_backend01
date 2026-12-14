// 本番ではSwaggerを出さない（API仕様の公開を防ぐ）
export function isSwaggerEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.NODE_ENV !== 'production';
}

// 本番は設定漏れ・'*' を起動エラーにする（フェイルクローズ）。開発は未設定ならOrigin反映で許可
export function resolveCorsOrigin(env: NodeJS.ProcessEnv): string | true {
  const corsOrigin = (env.CORS_ORIGIN ?? '').trim();
  const isProduction = env.NODE_ENV === 'production';

  if (isProduction) {
    if (corsOrigin === '') {
      throw new Error('CORS_ORIGIN が未設定です（本番では必須）');
    }
    if (corsOrigin === '*') {
      throw new Error('本番で CORS_ORIGIN に * は指定できません');
    }
    return corsOrigin;
  }

  return corsOrigin === '' ? true : corsOrigin;
}
