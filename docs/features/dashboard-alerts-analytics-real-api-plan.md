# ダッシュボード・アラート・利用統計の実API化 — CodeX向け指示書

- **作成日**: 2026-12-14
- **作成**: Claude（プラン・指示書担当）／ **実装**: CodeX ／ **レビュー**: Claude
- **対象**: `apps/api`（NestJS・読み取りAPI 2本の新設）＋ `apps/web`（3画面の作り替え）＋ `docs/api-specification.md`
- **DB変更**: なし（既存テーブル `device_alerts` / `daily_analytics` を読むだけ。マイグレーション無し）

> **実装者向け原則**: この指示書に書かれていない抽象化・依存・ファイル・クエリパラメータを追加しない。
> 迷ったら最小を選び、判断を指示書作成者に差し戻す。

---

## 0. 背景

管理画面のうち次の3画面が、実データではなくモック・固定値を表示している（2026-12-14 本番で確認）。

| 画面 | パス | 現状【確認済】 |
|---|---|---|
| ダッシュボード | `/` | `apps/web/src/app/(dashboard)/page.tsx` に数値・拠点名を**直書き**（稼働拠点12・渋谷/新宿/池袋 等）。本番の実データは拠点3・筐体10 |
| アラート | `/alerts` | `mockAlerts`（`apps/web/src/lib/mock-data.ts:103`）を表示。検索欄は見た目だけで未接続 |
| 利用統計 | `/analytics` | `mockAnalytics` / `mockSites` を表示。基準日 `2026-06-01` がハードコード |

**データ自体は既にDBに溜まっている【確認済】**。足りないのは管理画面向けの読み取りAPIだけ。
- アラート: 筐体が `POST /api/device/alerts` で送信 → `device.service.ts#sendAlert` が `device_alerts` に1行ずつ保存（`apps/api/src/device/device.service.ts:196`）
- 利用回数: 筐体が `POST /api/device/analytics/daily` で日次利用回数を送信 → `device.service.ts#sendDailyAnalytics` が `daily_analytics` に `(unitId, targetDate)` でUPSERT（同 `:230`）
- 管理画面からは筐体詳細の「直近アラート10件」（`units.service.ts#findOne`）でしか読まれていない

## 1. ユーザー確定方針（2026-12-14）

1. ダッシュボードの「アラート」カード = **警告中（`status='warning'`）の筐体数**。アラートに「対応済み」状態は無いので新設しない。`warning` は error/critical アラートで立ち、管理画面で「正常」に戻すまで残る（BUG-009 のラッチ）＝実質「未対応」。
2. ダッシュボードの利用状況 = **直近7日間（JST・今日を含む）**。利用統計画面の「直近7日間」と同じ数字にする。

---

## 2. データの流れ（本タスクの範囲）

```
筐体 → POST /device/alerts          → device_alerts（変更しない）
筐体 → POST /device/analytics/daily → daily_analytics（変更しない）
                                   │
                    【新設】GET /admin/alerts     ─┬→ /alerts（一覧・件数カード・検索・ページ送り）
                    【新設】GET /admin/analytics  ─┼→ /analytics（14日推移・拠点別）
                    既存 GET /admin/sites|units|contents ─┴→ /（ダッシュボード）
```
本タスクは**読み取りのみ**。どのテーブルにも書き込まない（write-set = なし）。

---

## 3. API①: `GET /api/admin/alerts`（新設）

### 3.1 配置
新規ディレクトリ `apps/api/src/admin/alerts/` に `alerts.module.ts` / `alerts.controller.ts` / `alerts.service.ts` / `dto/alert-query.dto.ts` / `alerts.service.spec.ts`。
`apps/api/src/app.module.ts` の imports に `AlertsModule` を追加（`UnitsModule` と同じ並び）。
構成・書き方は `apps/api/src/admin/units/`（controller / service / `UnitQueryDto` / `findAll` の `groupBy`）に**揃える**。

### 3.2 認可
`@Roles` を**付けない**＝ログイン済みの全ロール（master / editor / viewer）が閲覧可。【確認済】`RolesGuard` はロール指定なしなら通す（`roles.guard.ts:23`）。既存の筐体一覧GETと同じ。

### 3.3 クエリ（`AlertQueryDto extends PaginationDto`）
| パラメータ | 型 | 説明 |
|---|---|---|
| `page` / `limit` | 既存 `PaginationDto` | 既定 1 / 20、`limit` 最大100 |
| `keyword` | `@IsOptional() @IsString()` | 下記4項目の部分一致（大文字小文字無視）の OR |

`level` での絞り込みパラメータは**作らない**（画面に絞り込みUIが無いため）。

### 3.4 抽出条件
- `baseWhere = { unit: { status: { not: 'deleted' } } }` — **削除済み筐体のアラートは返さない**（一覧の筐体リンク先 `/units/:id` が404になるため。筐体一覧APIと同じ扱い）
- `keyword` があれば `baseWhere.OR = [alertType, detail, unitId, unit.unitName]` の `contains`（`mode: 'insensitive'`）
- 並び: `orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }]`（同時刻の並びを安定させる）
- `include: { unit: { select: { unitId, unitName, site: { select: { siteId, siteName } } } } }`

### 3.5 レスポンス（`data` の中身。外側の `result/data/message` は既存の TransformInterceptor が付ける）
```json
{
  "items": [
    { "id": "uuid", "unitId": "UNIT-XXXX", "alertType": "main_power_loss", "deviceName": null,
      "detail": "…", "level": "error", "occurredAt": "2026-12-10T02:47:00.000Z", "createdAt": "…",
      "unit": { "unitId": "UNIT-XXXX", "unitName": "串田4号機", "site": { "siteId": "LOC-0003", "siteName": "…" } } }
  ],
  "total": 12, "page": 1, "limit": 20,
  "levelCounts": { "info": 0, "warning": 3, "error": 8, "critical": 1 }
}
```
- 件数は **`prisma.deviceAlert.groupBy({ by: ['level'], where: baseWhere, _count: { _all: true } })` の1クエリだけ**から作る（`count` は呼ばない）:
  - `total` = 全グループの `_count._all` の合計（未知の level も含む）
  - `levelCounts` = **既知の4値（`info`/`warning`/`error`/`critical`）だけ**を0埋めで取り出したもの
  - 【方針】`total` と `levelCounts` を同じクエリの結果から作るので、アラート受信中でも同じレスポンス内で食い違わない（「全N件 = カード合計 + 未知 level の件数」が常に成り立つ）。`count` と `groupBy` を別クエリにすると、その間に届いたアラートの分だけずれる
  - 【確認済】筐体側の `CreateAlertDto.level` は `@IsString()` のみで値の検証が無い（`device/dto/alert.dto.ts:20-23`）。未知の level の行も `items` と `total` には入るが、`levelCounts` には入らない。**筐体側DTOは本タスクで変更しない**（筐体クライアントへの影響が読めないため）。
- `items`（`findMany`）と `groupBy` は `Promise.all` で並列実行する。`items` は別クエリなので、受信中は一覧の中身と `total` が1〜2件ずれることがあるが、ページ表示の目安なので許容する
- 不採用: `$transaction` の分離レベル（RepeatableRead）で `count`・`groupBy` を同じスナップショットにする案 — 1クエリから導出できるので不要

---

## 4. API②: `GET /api/admin/analytics`（新設）

### 4.1 配置・認可
`apps/api/src/admin/analytics/` に module / controller / service / `analytics.service.spec.ts`。`app.module.ts` に登録。`@Roles` なし（全ロール閲覧可）。
**クエリパラメータは受け付けない**（期間は固定14日。可変期間は作らない）。

### 4.2 期間（JST基準）
- 定数: `ANALYTICS_DAYS = 14` / `RECENT_DAYS = 7` / `JST_OFFSET_MS = 9 * 60 * 60 * 1000`
- `to` = JSTの今日（`new Date(Date.now() + JST_OFFSET_MS).toISOString().slice(0, 10)`）
- `from` = `to` の13日前（`to` を含めて14日）。`recentFrom` = `to` の6日前（`to` を含めて7日）
- 【確認済】`targetDate` は `@db.Date`（`schema.prisma:161`）。筐体は `"2026-04-06"` 形式の日付文字列を送り、`new Date(dto.targetDate)` で保存している。Prismaからは UTC 0時の Date で返るので、**日付キーは `targetDate.toISOString().slice(0, 10)`** で作る。
- 検索条件は `targetDate: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) }`
- 【方針】本番の Fargate は UTC で動くため、`new Date().getDate()` 等のローカル時刻APIは**使わない**（JSTの日付とずれる）。

### 4.3 集計
1. `dailyAnalytics.findMany({ where: 上記, select: { unitId, targetDate, useCount, unit: { select: { siteId: true } } } })`
2. `site.findMany({ where: { status: { not: 'deleted' } }, select: { siteId, siteName } })`
3. JSで集計（件数は「筐体数×14日」程度なので DB の groupBy にしない）:
   - `daily`: `from`〜`to` の14日を**全日0埋め**し、日付昇順で `{ date, total }`
   - `totalUse`: 14日合計 ／ `recentTotal`: 直近7日合計
   - `sites`: 2 の全拠点について `{ siteId, siteName, total, recentTotal }`（利用0の拠点も0で含める）。並びは `recentTotal` 降順 → 同値は `siteId` 昇順

### 4.4 含める／含めないの定義（不変条件）
- **合計（`daily` / `totalUse` / `recentTotal`）には全筐体の利用を含める**。削除済み筐体・拠点未割当の筐体の過去の利用も実績なので除外しない。
- **拠点別（`sites`）には削除されていない拠点だけを出す**。筐体の `siteId` で拠点に振り分け、`siteId` が null の筐体・削除済み拠点の筐体の分は拠点別に出ない。
- よって「拠点別の合計 ≦ 全体合計」になり得る。これは仕様（画面に注記は出さない）。

### 4.5 レスポンス
```json
{
  "from": "2026-12-01", "to": "2026-12-14",
  "daily": [ { "date": "2026-12-01", "total": 0 }, … 14件 ],
  "totalUse": 120, "recentTotal": 64,
  "sites": [ { "siteId": "LOC-0003", "siteName": "アーティフィス桜ノ宮", "total": 80, "recentTotal": 40 } ]
}
```

---

## 5. フロント

### 5.1 `apps/web/src/lib/api-client.ts`
- 型を追加: `AlertLevelCounts`、`AlertsResponse`（`items: DeviceAlert[]`、`total`、`page`、`limit`、`levelCounts`）、`AnalyticsSummary`（4.5 の形）
  - `DeviceAlert` は既存の `mock-data.ts` の型を import して使う。ただし `level` は API が未知の値も返し得るので `string` に広げる（`mock-data.ts:57` の `DeviceAlert.level` を `string` に変更）。`unit.site` には `siteId` も追加する
- メソッドを追加: `getAlerts(params?: { page?: number; limit?: number; keyword?: string })`（`getUnits` と同じ URLSearchParams の組み立て方）、`getAnalytics()`

### 5.2 `/alerts`（`apps/web/src/app/(dashboard)/alerts/page.tsx`）
- `mockAlerts` をやめ、`api.getAlerts({ page, limit: PAGE_SIZE, keyword })` で取得。`PAGE_SIZE = 20`
- 取得・ローディング・エラー表示・検索・ページ送りは **`/units`（`units/page.tsx`）の実装パターンに揃える**:
  - 検索は入力のたびに取得（keyword 依存の `useEffect`）。**`onChange` で `setPage(1)` も呼ぶ**（`units/page.tsx:132-134` と同じ。2ページ目で入力すると page=2 のまま取得してしまう不具合を防ぐ）
  - ページ送りは「前へ／次へ ＋ `X / Y ページ（全N件）`」。`total > PAGE_SIZE` のときだけ表示
  - **【/units と違う点・必須】古い応答で上書きしない**: 連続入力やページ送りで要求が重なると、先に出した要求の応答が後から届いて最新の結果を上書きし得る（`/units` は対策していない【確認済 `units/page.tsx:36-58`】ので、ここは真似しない）。**最新の要求の応答だけが `items`・`total`・`levelCounts`・`error`・`isLoading` を更新する**。実装は取得を行う `useEffect` 内で `let ignore = false` を作り、クリーンアップで `ignore = true` にし、`ignore` のときは state を一切更新しない（`finally` の `setIsLoading(false)` も含む）。`AbortController` やライブラリは使わない。`/units` 側の修正は本タスクに含めない
- 件数カード4枚は `levelCounts` の値を表示（現ページ20件から数えない）
- 見出しの「全N件」は `total`
- 0件のときは「アラートはありません」を表示
- アラート1件の表示（色・バッジ・筐体リンク・拠点名・deviceName・日時）は今の見た目のまま。ただし **level のバッジは今の書き方（`statusLabels[alert.level] ?? …`、`alerts/page.tsx:93-94`）を使わない**:
  - 【確認済】`statusLabels`（`mock-data.ts:174`）は筐体・拠点・ライセンス等の状態と共用の辞書。未知の level が `normal`・`active`・`valid` などだと「正常」「稼働中」「有効」と表示され、集計から外れているのに既知の状態に見えてしまう
  - `mock-data.ts` の `statusLabels` の直後に、次の2つだけを追加する:
    ```ts
    export const ALERT_LEVELS = ["info", "warning", "error", "critical"] as const
    // 既知4値だけ statusLabels を使い、それ以外は受信した値をそのまま表示する
    export function getAlertLevelBadge(level: string): { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
    ```
    既知4値なら `statusLabels[level]`、それ以外は `{ label: level, variant: "outline" }`（大文字化・翻訳しない。受信した値のまま）
  - `/alerts` の一覧と、ダッシュボードの「最近のアラート」（§5.4）の両方でこの関数を使う
  - 左端の色の丸（`levelColor`）は今のまま（未知の値は既に灰色になる）
  - API側の `levelCounts` の既知4値と同じ定義なので、フロントの `ALERT_LEVELS` を変えるときは §3.5 も揃える

### 5.3 `/analytics`（`apps/web/src/app/(dashboard)/analytics/page.tsx`）
- `mockAnalytics` / `mockSites` とハードコードの基準日をやめ、`api.getAnalytics()` の結果をそのまま描画する（フロントで日付計算・集計をしない）
- カード: 総利用回数（14日間）=`totalUse` ／ 直近7日間=`recentTotal` ／ 日平均（7日間）=`Math.round(recentTotal / 7)`
- 日別棒グラフ: `daily` を描画。ラベルは `date`（`YYYY-MM-DD`）から文字列分解で `M/D` を作る（`new Date(date)` はブラウザのタイムゾーンで日付がずれ得るので使わない）
- 拠点別: `sites` を描画（「回/7日」は `recentTotal`）。1位バッジは `recentTotal > 0` のときだけ付ける
- ローディング・エラー表示は他画面と同じ形

### 5.4 `/`（ダッシュボード、`apps/web/src/app/(dashboard)/page.tsx`）
- `"use client"` を付け、`useEffect` で次を `Promise.all` で取得。**新しいAPIは作らない**（既存＋上記2本で足りる）

| 表示 | データ源 | 内容 |
|---|---|---|
| 稼働拠点 | `api.getSites({ limit: 100 })` | 値 = `status === 'active'` の拠点数、説明 = `全{items.length}拠点中` |
| 稼働筐体 | `api.getUnits({ limit: 1 })` | 値 = `statusCounts.normal`、説明 = `全{total}台中`、補足 = 稼働率 `Math.round(normal / total * 100)%`（`total === 0` なら `-`） |
| 配信コンテンツ | `api.getContents({ limit: 1 })` | 値 = `total`、説明 = `登録済み` |
| アラート | 同じ `getUnits` の `statusCounts.warning` | 値 = 警告中の筐体数、説明 = `警告中の筐体`、`alert: true` の強調表示は値が1以上のときだけ |
| 最近のアラート | `api.getAlerts({ limit: 5 })` | 筐体名＋alertType、拠点名・発生日時（`formatDateTime`）、levelバッジ（`getAlertLevelBadge`、§5.2）。0件なら「アラートはありません」。カード見出しから `/alerts` へリンク |
| 利用状況 | `api.getAnalytics()` | 見出しを「直近7日間の利用状況」に変更。合計 = `recentTotal`、拠点別 = `sites` の `recentTotal`（並びはAPIのまま） |

- 現在の `trend`（「+2 今月」「3 配信待ち」等）は**削除**する（根拠データが無い）。稼働筐体の稼働率だけ残す
- 1つのAPIが失敗しても画面全体をエラーにする（他画面と同じく1つのエラーメッセージ表示でよい。カード単位の部分表示はしない）
- `getSites` は最大100件まで。`// TODO(2026-12-14): 簡易実装 — 拠点が100件を超えたら稼働拠点数が不正確。超える見込みが出たら集計APIを追加` を1行残す

### 5.5 `apps/web/src/lib/mock-data.ts`
- 本タスク後に使われなくなる `mockSites` / `mockUnits` / `mockContents` / `mockAlerts` / `mockAnalytics` と `DailyAnalytics` 型を**削除**する【確認済: これらを import しているのは alerts/analytics 画面だけ】
- 型（`Site`/`Unit`/`Content`/`DeviceAlert`）とヘルパー（`getEffectiveLicenseStatus`/`format*`/`statusLabels`）は他画面が使っているので**残す**。ファイル名の変更もしない。追加は §5.2 の `ALERT_LEVELS` / `getAlertLevelBadge` だけ
- 削除後に `grep -rn "mock[A-Z]" apps/web/src` で残存参照が0件であることを確認

---

## 6. ドキュメント

`docs/api-specification.md` の「3. 管理画面系 API」に、コンテンツ管理（3.5）の後ろへ「アラート（Alerts）」「利用統計（Analytics）」の節を追加。既存の筐体一覧（`GET /api/admin/units`）の節と同じ粒度で、クエリ・レスポンス例・4.4 の含める/含めない定義を書く。

---

## 7. テスト（`jest`。既存 `units.service.spec.ts` の PrismaService モックの書き方に揃える）

**alerts.service.spec.ts**
1. `findMany`/`groupBy` に渡る `where` に `unit.status not deleted` が入る。`count` は呼ばれない
2. `keyword` 指定時、4項目の OR（`insensitive`）になる
3. `levelCounts` は既知4値を0埋めし、未知の level（例 `fatal`）は含めない。`total` は未知 level を含む全グループの合計（例: `error` 2件・`fatal` 1件 → `total` 3・`levelCounts.error` 2）
4. `orderBy` が `occurredAt desc, id desc`

**analytics.service.spec.ts**（`jest.useFakeTimers().setSystemTime(...)` で時刻固定）
1. **UTC 15:30 の時刻（JST では翌日 0:30）で `to` が JST の日付になる**（UTC日付にならない）
2. `daily` が14件・日付昇順・データの無い日が0
3. `recentTotal` が直近7日だけを合計する（8日前の分は入らない）
4. 拠点別: 利用0の拠点が0で出る／`siteId` null の筐体の分は拠点別に入らないが `totalUse` には入る
5. 拠点の並びが `recentTotal` 降順、同値は `siteId` 昇順

フロントの自動テスト基盤は無いので、§9 の手動確認で担保する。

---

## 8. スコープ外（やらないこと）

- アラートの「対応済み」管理・既読化・削除（DB変更を伴う。方針1で不採用）
- アラートの level 絞り込みUI／APIパラメータ、期間指定、CSV出力
- 利用統計の期間変更（14日固定）、筐体別グラフ、グラフライブラリの導入（今のdiv棒グラフのまま）
- ダッシュボード専用の集計API（既存APIの組み合わせで足りる）
- 筐体側API（`/api/device/*`）・`CreateAlertDto` の変更
- `device_alerts` への index 追加（現データ量では不要）
- 自動更新（ポーリング）・リアルタイム更新
- 新しい npm 依存の追加

---

## 9. 完了条件（観測できる値で確認）

**ローカル**
- [ ] `apps/api`: jest 全件パス（新規 spec 2本を含む）、`tsc`/build 成功
- [ ] `apps/web`: build 成功、`grep -rn "mock[A-Z]" apps/web/src` が0件

**本番（Claude がブラウザで確認。データは書き換えない）**
- [ ] `/` の稼働拠点・筐体数・コンテンツ数が、`/sites`・`/units`・`/contents` の件数と一致（2026-12-14 時点: 拠点3・筐体10・正常7・警告2・コンテンツ2）
- [ ] `/` のアラートカードが `/units` の「警告」件数と一致
- [ ] `/alerts` に実アラートが出る（例: 串田4号機 `main_power_loss`、社内テスト機（レノ）`progression_api_error`）。件数カード4枚の合計は、未知の level（4値以外）のアラートが無ければ「全N件」と一致し、あればその件数だけ少ない（§3.5 の仕様どおり。`total` と `levelCounts` は同じクエリから作るので、アラート受信中でもこの関係は崩れない）。差が出た場合は、一覧にその未知 level の行があることを確認する
- [ ] `/alerts` の検索で筐体名・alertType で絞り込める
- [ ] `/analytics` の日別グラフの右端が JST の今日の日付
- [ ] 3画面ともコンソールエラーなし
- [ ] 未認証で `GET /api/admin/alerts`・`/api/admin/analytics` が 401

---

## 10. デプロイ

- マイグレーション・env・Secret の変更なし。タスク定義は `:latest` イメージを参照しているので、**新しいイメージのビルドと ECR への push をしない限り、`--force-new-deployment` だけではコードは反映されない**。
- 手順は `docs/features/security-check-2026-12-node-22.23.5-and-deps-plan.md` の **§5-1〜§5-6（事前準備・ロールバック元の記録・クリーンな作業ツリー・api・web のビルドとデプロイ・ロールバック）をそのまま使う**。次の点だけ読み替える:
  - `SHA` は本タスクのレビュー済みコミット（§4 の `/security-check` は依存を変えていないので不要）
  - `node -v` が `v22.23.5` であることの確認はそのまま行う（ベースイメージは変えていない）
- **ビルドするコミットの条件（他タスクの変更を消さない）**: api イメージはコード全体を入れ替えるので、`SHA` は**本番に反映済みの他タスクの変更をすべて含む**コミットでなければならない。特に A3（`swagger-cors-hardening-plan.md`）を先に本番へ出した場合は、A3 のデプロイに使ったコミットを含むこと。§5-3 で作業ツリーを作る前に確認する:
  ```bash
  git merge-base --is-ancestor <先に本番へ出したコミットのSHA> "$SHA" && echo OK   # OK が出ないなら、そのコミットではビルドしない
  ```
  - 「先に本番へ出したコミット」は**稼働中の api の digest と、デプロイ時の記録を突き合わせて決める**。ECR には `:latest` しか push していない（参照先 §5-1 の `push_latest`。`:<SHA>` タグはローカルにしか無い）ので、ECR から SHA は分からない
    1. 参照先 §5-2 で記録した稼働中の digest（`ROLLBACK_DIGEST_api`）を使う
    2. 過去のデプロイで記録した「`SHA` と `NEW_DIGEST_api` の組」（参照先 §5-4 の「記録」・§6 の完了条件。プロジェクトメモに残っている）から、その digest の組を探す。記録が digest の先頭だけ（8桁以上）の場合は先頭一致で照合する。2026-12-14 時点の稼働は `a97bdcd`（api digest `3090190a…`、2026-12-08 デプロイ）
    3. **組が見つからない・複数に当たる場合は、ビルドに進まず止めて報告する**（推測で SHA を決めない）
  - 本タスクのデプロイでも、参照先と同じく **`SHA` と `NEW_DIGEST_api`（web を出したら `NEW_DIGEST_web` も）の組を、digest を省略せずに記録する**（次のデプロイがこの手順で照合できるように）
- **順序と、web に進む条件（必須）**: API → web。更新要求を出した順番だけでは足りない（旧APIのタスクが残っている間に新webが旧APIを呼び得る）。**次の3つがすべて確認できるまで web のビルド・デプロイに進まない**:
  1. api の今回の deployment が `COMPLETED` で、稼働中の全タスクが新しい digest（§5-4 の判定①〜③）
  2. 未認証の `GET https://fhwm.jp/api/admin/alerts` と `/api/admin/analytics` が **401**（404 なら新APIのタスクではない）
  3. ログイン済みのブラウザ（ユーザー本人がログイン）で、両APIが 200 と §3.5・§4.5 の形の `data` を返す
- web も §5-5 の判定どおり、全タスクが新しい digest になったことを確認してから §9 の本番確認に入る
- **ロールバックの順序（参照先 §5-6 の「api だけ戻す」をそのまま使わない）**: 新しい web は新しいAPI（`/admin/alerts`・`/admin/analytics`）に依存するので、web を新版のまま api だけ旧版に戻すと、ダッシュボード・アラート・利用統計の3画面がエラーになる。
  - **web を出す前**に api だけ戻す場合: 参照先 §5-6 のとおり api だけ戻してよい（web はまだ旧版）
  - **web を出した後**に api を旧版へ戻す必要がある場合: **先に web を §5-6 で旧版に戻し、稼働中の全 web タスクが旧 digest になったことを確認してから** api を戻す。両方を同時に戻さない
  - web だけ戻す場合（新 api のまま）は問題ない（旧 web は新APIを呼ばず、既存APIは変わっていない）
