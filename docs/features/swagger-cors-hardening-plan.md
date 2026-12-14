# 本番Swaggerの無効化とCORS設定漏れ時のフェイルクローズ — CodeX向け指示書

- **作成日**: 2026-12-14
- **作成**: Claude（プラン・指示書担当）／ **実装**: CodeX ／ **レビュー**: Claude
- **対象**: `apps/api` のみ（`main.ts` ＋ 新規の小さな純粋関数ファイル1つ＋そのテスト）、ドキュメント3ファイル
- **DB・依存・env・Secret の変更**: なし

> **実装者向け原則**: この指示書に書かれていない抽象化・依存・ファイル・環境変数を追加しない。
> 迷ったら最小を選び、判断を指示書作成者に差し戻す。

---

## 0. 背景

2026-10 のセキュリティチェックで残っていた指摘2件（`api-security-hardening-plan.md:230` に「他の指摘」として記録）。

| 指摘 | 現状【確認済 2026-12-14】 |
|---|---|
| 本番で Swagger UI が公開 | `main.ts:44-51` が環境に関係なく常に `SwaggerModule.setup('api/docs', …)` する。本番 `https://fhwm.jp/api/docs` と `/api/docs-json` が**未認証で 200**。筐体向けAPIを含む全エンドポイントと入力形式が見える |
| CORS 未設定時に `*` | `main.ts:24-27` が `origin: process.env.CORS_ORIGIN \|\| '*'`。**本番は `CORS_ORIGIN=https://fhwm.jp` が設定済み**で、他オリジンからの要求には `Access-Control-Allow-Origin: https://fhwm.jp` を返す（curl で確認）。問題は「設定し忘れると全許可になる」コードの既定値だけ |

その他の確認済み事項:
- 本番 API タスク定義（`sinmirai-api:8`）の env に `NODE_ENV=production` と `CORS_ORIGIN` が**ある**
- ALB のヘルスチェックは `/api/health`（`sinmirai-api-tg`）。Swagger に依存する仕組みは無い
- e2e テスト（`apps/api/test/*.e2e-spec.ts`）は `moduleRef.createNestApplication()` で組み立てており、`main.ts` の `bootstrap()` を通らない＝本変更の影響を受けない
- 環境変数は `process.env` を直接読む書き方（`main.ts` の既存パターン）

## 1. ユーザー確定方針（2026-12-14）

- **Swagger は本番（`NODE_ENV=production`）では出さない**。開発環境では今までどおり `/api/docs` で使える。切替用の新しい環境変数は**作らない**。
- 筐体アプリ開発者など外部への仕様共有は `docs/api-specification.md` で行う。

---

## 2. 実装

### 2.1 新規 `apps/api/src/bootstrap-options.ts`（純粋関数のみ・副作用なし）

入力: 環境変数のオブジェクト（`NodeJS.ProcessEnv`）／出力: 値を返すだけ。`process.env` を直接読まない・ログを出さない・例外以外の副作用なし。

```ts
// I/O 契約
export function isSwaggerEnabled(env: NodeJS.ProcessEnv): boolean
export function resolveCorsOrigin(env: NodeJS.ProcessEnv): string | true
```

**`isSwaggerEnabled`**: `env.NODE_ENV !== 'production'` を返す。

**`resolveCorsOrigin`**（`CORS_ORIGIN` は前後の空白を除いてから判定）:

| `NODE_ENV` | `CORS_ORIGIN` | 結果 |
|---|---|---|
| `production` | 有効な値（例 `https://fhwm.jp`） | その文字列を返す |
| `production` | 未設定・空文字 | `Error('CORS_ORIGIN が未設定です（本番では必須）')` を throw |
| `production` | `*` | `Error('本番で CORS_ORIGIN に * は指定できません')` を throw |
| それ以外 | 有効な値 | その文字列を返す |
| それ以外 | 未設定・空文字 | `true` を返す（リクエストの Origin をそのまま許可。ローカル開発用） |
| それ以外 | `*` | `'*'` を返す（開発者が明示したので従う） |

- 【方針】本番は**フェイルクローズ**＝設定漏れを起動時のエラーにする。起動に失敗したタスクは ALB のヘルスチェックに通らず、デプロイが完了しないので気づける（全許可のまま動き続けるより安全）。
- カンマ区切りの複数オリジン対応は**しない**（今は1つで足りている）。

### 2.2 `apps/api/src/main.ts` の変更

- CORS:
  ```ts
  app.enableCors({
    origin: resolveCorsOrigin(process.env),
    credentials: true,
  });
  ```
  `resolveCorsOrigin` が `true` を返したときだけ `logger.warn('CORS_ORIGIN が未設定のため、すべての Origin を許可します（開発環境のみ）')` を出す。
  - `resolveCorsOrigin` の呼び出しは **`NestFactory.create` の直後・`app.listen` より前**に置く（throw したら listen しない）。
- Swagger: 今の `DocumentBuilder`〜`SwaggerModule.setup` の塊を `if (isSwaggerEnabled(process.env)) { … }` で囲む。中身は変えない。
- 起動ログの `Swagger UI: …` の行も同じ条件の中へ移す（本番で出ない URL をログに出さない）。
- `helmet` / `ValidationPipe` / フィルタ / インターセプタ / `trust proxy` / ポートは**触らない**。

### 2.3 テスト `apps/api/src/bootstrap-options.spec.ts`（jest）

2.1 の表を全行テストする（`isSwaggerEnabled` は `production` / `development` / 未設定 の3ケース）。加えて:
- `CORS_ORIGIN=' https://fhwm.jp '`（前後空白）→ 空白を除いた値を返す
- `CORS_ORIGIN='   '`（空白のみ）× `production` → throw

---

## 3. ドキュメント

| ファイル | 変更 |
|---|---|
| `docs/api-specification.md:29` | 「Swagger UI（本番）」の行を「Swagger UI（開発環境のみ）`http://localhost:{API_PORT}/api/docs`。本番では無効」に変更 |
| `docs/api-specification.md:32` | CORS の行に「未設定だと本番は起動エラー（`*` も不可）」を追記 |
| `docs/api-specification.md:967` | 「最新仕様はこちらが正」を「開発環境で参照可能。本番では無効。外部共有は本仕様書で行う」に変更 |
| `CLAUDE.md:37` / `AGENTS.md:37` | `/api/docs — Swagger UI` → `/api/docs — Swagger UI（開発環境のみ）` |

`docs/aws-setup-guide.md` は App Runner 時代の古い記述が残っているが、本タスクでは触らない（C4 で別対応）。

---

## 4. スコープ外（やらないこと）

- Swagger 切替用の環境変数（`SWAGGER_ENABLED` 等）、Basic 認証での保護
- CORS の複数オリジン対応、オリジンの正規表現・ワイルドカード指定
- `@nestjs/config` の `ConfigService` への書き換え、env のスキーマ検証の導入
- `helmet` の設定変更、CSP の調整
- web 側・筐体向けAPI・DB の変更
- タスク定義（env）の変更（本番の `NODE_ENV` / `CORS_ORIGIN` は既に正しい）

---

## 5. 完了条件（観測できる値）

**ローカル**
- [ ] `bootstrap-options.spec.ts` を含む jest 全件パス、`tsc` / build 成功
- [ ] 下の3つの起動確認を行う。**前提（環境ファイルの読み込み）**: API は起動時に `apps/api/.env.local` と `.env` を読み込む（`app.module.ts:24-27` の `envFilePath`）。この作業環境の `.env` には `NODE_ENV` が入っているので、**シェルで変数を消す（`unset`）だけでは「未設定」にならない**（`.env` の値が入る）。
  - 【確認済】`@nestjs/config` は**シェルに既にある変数を上書きしない**（`config.module.js` の `assignVariablesToProcess` が `key in process.env` の変数を飛ばす）。空文字でも「ある」扱いになる。そこで、確認したい値を**起動コマンドで明示的に渡す**（`.env` は編集しない・中身を表示しない）
  - 「`CORS_ORIGIN` 未設定」は `CORS_ORIGIN=`（空文字）で渡す。`resolveCorsOrigin` は前後の空白を除いて空なら未設定と同じに扱う（§2.1）ので、この確認になる。「`NODE_ENV` が本番以外」は `NODE_ENV=development` で渡す（`unset` の場合と同じ分岐。真の未設定は §2.3 の単体テストで確認済みとする）
- [ ] `NODE_ENV=development` で起動 → `/api/docs` が開ける（従来どおり）
- [ ] `NODE_ENV=production CORS_ORIGIN=` で起動 → `CORS_ORIGIN が未設定です` のエラーで起動しない
- [ ] `NODE_ENV=production CORS_ORIGIN=http://localhost:3001` で起動 → `/api/docs` が 404、`/api/health` が 200

**本番（デプロイ後に Claude が curl で確認）**
- [ ] `https://fhwm.jp/api/docs` と `/api/docs-json` が **404**
- [ ] `/api/health` が 200
- [ ] `Origin: https://evil.example` での `/api/health` と `OPTIONS /api/auth/login` の応答が、デプロイ前と同じく `Access-Control-Allow-Origin: https://fhwm.jp`（他オリジンを許可しない）
- [ ] 管理画面 `https://fhwm.jp/login` からログインでき、一覧画面が表示される（CORS が壊れていない）

---

## 6. デプロイ

- **api のみ**。web は変更なし。
- マイグレーション・env・Secret の変更なし。タスク定義は `:latest` イメージを参照しているので、**新しいイメージのビルドと ECR への push をしない限り、`--force-new-deployment` だけではコードは反映されない**。
- 手順は `docs/features/security-check-2026-12-node-22.23.5-and-deps-plan.md` の **§5-1〜§5-4 と §5-6（事前準備・ロールバック元の記録・クリーンな作業ツリー・api のビルドとデプロイ・ロールバック）をそのまま使う**。§5-5（web）は行わない。読み替え:
  - `SHA` は本タスクのレビュー済みコミット（§4 の `/security-check` は依存を変えていないので不要）
  - `node -v` が `v22.23.5` であることの確認はそのまま行う
- **ビルドするコミットの条件（他タスクの変更を消さない）**: api イメージはコード全体を入れ替えるので、`SHA` は**本番に反映済みの他タスクの変更をすべて含む**コミットでなければならない。特に A2（`dashboard-alerts-analytics-real-api-plan.md`）を先に本番へ出した場合は、A2 のデプロイに使ったコミットを含むこと（含まないと新APIが消え、A2 の新しい web の3画面がエラーになる）。§5-3 で作業ツリーを作る前に確認する:
  ```bash
  git merge-base --is-ancestor <先に本番へ出したコミットのSHA> "$SHA" && echo OK   # OK が出ないなら、そのコミットではビルドしない
  ```
  - 「先に本番へ出したコミット」は**稼働中の api の digest と、デプロイ時の記録を突き合わせて決める**。ECR には `:latest` しか push していない（参照先 §5-1 の `push_latest`。`:<SHA>` タグはローカルにしか無い）ので、ECR から SHA は分からない
    1. 参照先 §5-2 で記録した稼働中の digest（`ROLLBACK_DIGEST_api`）を使う
    2. 過去のデプロイで記録した「`SHA` と `NEW_DIGEST_api` の組」（参照先 §5-4 の「記録」・§6 の完了条件。プロジェクトメモに残っている）から、その digest の組を探す。記録が digest の先頭だけ（8桁以上）の場合は先頭一致で照合する。2026-12-14 時点の稼働は `a97bdcd`（api digest `3090190a…`、2026-12-08 デプロイ）
    3. **組が見つからない・複数に当たる場合は、ビルドに進まず止めて報告する**（推測で SHA を決めない）
  - 本タスクのデプロイでも、参照先と同じく **`SHA` と `NEW_DIGEST_api` の組を、digest を省略せずに記録する**（次のデプロイがこの手順で照合できるように）
- §5-4 の判定①〜③（今回の deployment が `COMPLETED`・稼働中の全タスクが新しい digest）を確認してから §5 の本番確認に入る。digest が揃う前に curl すると、旧タスクが応答して `/api/docs` が 200 のままに見えることがある
- 万一タスクが起動しない場合は CloudWatch Logs で `CORS_ORIGIN` のエラーが出ていないか確認する（本番 env には設定済みなので出ない想定）。
