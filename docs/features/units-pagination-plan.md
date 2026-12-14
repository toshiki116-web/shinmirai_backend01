# 筐体管理画面 ページネーション実装 指示書

## 背景・目的
- 対象画面: 筐体管理画面 `/units`（本番 https://fhwm.jp/units ）
- 現状、フロントは固定で `limit:100` の全件一括取得で、ページネーションUIが無い。
- 筐体数が増えても破綻しないよう、**1ページ20件**のページネーション付きUIにする。

## 現状整理（調査済み）
| 項目 | 状態 |
|---|---|
| API `/api/admin/units` のページネーション | ✅ 対応済み（`page`/`limit`/`skip`/`take`・`total`返却）。`UnitQueryDto` extends `PaginationDto` |
| API クライアント `getUnits()` | ✅ `page`/`limit`/`keyword` を送れる（`apps/web/src/lib/api-client.ts:236`） |
| フロント `/units` ページ | ❌ ページネーション未実装。`limit:100` 固定（`apps/web/src/app/(dashboard)/units/page.tsx:35`） |
| ステータス集計カード（正常/警告/停止/保守中） | ⚠️ 取得済みの`units`配列を数えて表示（`page.tsx:70,76,82,88`）。**ページ分割すると20件分しか数えなくなる** |
| shadcn/ui Pagination コンポーネント | ❌ 未導入（前へ/次へボタン方式で実装する） |

## 方針（ユーザー確定事項）
- **集計カードは「全体の集計」を維持する**（現ページ20件だけの集計にはしない）。
  → ページ分割すると取得分から数えられなくなるため、**API側に全件ベースのステータス集計を追加**する。
- ページネーションUIは既存の「筐体詳細のログ一覧」と同じ **前へ/次へ + 「X / Y ページ」** 方式に統一する（参考: `apps/web/src/app/(dashboard)/units/[unitId]/page.tsx:397-421`）。

## ⚠️ レビュー反映（着手前に必読・要対応）
レビューで判明した、見落とすと不具合になる点。**特に下記2点は必ず対応してから実装すること。**

1. **【要修正】`status=deleted` で削除済み筐体が露出し得る**
   現状 `UnitQueryDto.status` は `@IsString()` のみ（`apps/api/src/admin/units/dto/unit-query.dto.ts:16-19`、enumはSwagger表記だけで未バリデーション）。本指示書の `listWhere.status = query.status` は既定の `status: { not: 'deleted' }` を**上書き**するため、`/api/admin/units?status=deleted` を直接叩くと削除済みが返り得る。
   → **対策（後述4で対応）**: DTOに `@IsIn([...])` を付与し、さらにサービス側でも許可ステータス以外は無視する二重防御を入れる。

2. **【要修正】検索が「入力のたびにライブ取得」される既存挙動との矛盾**
   `fetchUnits` は `keyword` 依存で `useEffect` から呼ばれる＝**送信時だけでなく入力1文字ごとに現在ページで再取得が走る**。`onSubmit` だけで page を1に戻す案だと、2ページ目で検索語を打つと一瞬 `page=2` の検索結果を取得してしまう。
   → **対策（後述3-3で対応）**: ライブ検索を維持する方針とし、`Input` の `onChange` でも `setPage(1)` する。

3. **【堅牢化】旧API×新フロントの過渡期に `statusCounts` undefined でクラッシュし得る**
   切替タイミングで `data.statusCounts` が `undefined` だと `statusCounts.normal` 参照で落ちる。
   → **対策（後述3-2で対応）**: `setStatusCounts(data.statusCounts ?? DEFAULT_STATUS_COUNTS)` でフォールバック。

---

## 実装内容

### 0. API側 — `status` バリデーションを厳格化（削除済み露出の防止・要修正1）

**ファイル: `apps/api/src/admin/units/dto/unit-query.dto.ts`**

`status` に `@IsIn(...)` を追加し、許可ステータス以外（特に `deleted`）を弾く:
```typescript
import { IsIn, IsOptional, IsString } from 'class-validator';

// 共通定数化（service と spec でも使えるよう export 推奨）
export const UNIT_STATUSES = ['normal', 'warning', 'stop', 'maintenance'] as const;

// ...
  @ApiPropertyOptional({ description: 'ステータス絞り込み', enum: UNIT_STATUSES })
  @IsOptional()
  @IsIn(UNIT_STATUSES)
  status?: string;
```
さらに**サービス側でも二重防御**として、`query.status` が許可リストに含まれる場合のみ `listWhere.status` を上書きする（後述1のコード参照）。これによりバリデーションをすり抜けても `status: { not: 'deleted' }` が維持される。

### 1. API側 — ステータス集計を追加

**ファイル: `apps/api/src/admin/units/units.service.ts`** の `findAll()`（L27-67）を改修。

ポイント:
- `where` を「リスト用」と「集計用」に分離する。
  - **集計用 `baseWhere`**: `status: { not: 'deleted' }` + `keyword` + `siteId`（= ステータス絞り込みは含めない）
  - **リスト用 `listWhere`**: `baseWhere` に加えて `query.status` があれば上書き
- `Promise.all` に `prisma.unit.groupBy({ by: ['status'], where: baseWhere, _count: { _all: true } })` を追加。
- 4ステータス（`normal` / `warning` / `stop` / `maintenance`）のカウントを 0 埋めで組み立て、レスポンスに `statusCounts` として返す。

改修後イメージ:
```typescript
async findAll(query: UnitQueryDto) {
  // 集計・リスト共通の基底条件（ステータス絞り込みは含めない）
  const baseWhere: Prisma.UnitWhereInput = { status: { not: 'deleted' } };

  if (query.keyword) {
    baseWhere.OR = [
      { unitId: { contains: query.keyword, mode: 'insensitive' } },
      { pcUuid: { contains: query.keyword, mode: 'insensitive' } },
      { unitName: { contains: query.keyword, mode: 'insensitive' } },
    ];
  }
  if (query.siteId) {
    baseWhere.siteId = query.siteId;
  }

  // 一覧用条件: 許可ステータスのときのみ上書き（deleted等の露出を二重防御）
  const listWhere: Prisma.UnitWhereInput = { ...baseWhere };
  if (query.status && UNIT_STATUSES.includes(query.status as any)) {
    listWhere.status = query.status;
  }

  const [items, total, grouped] = await Promise.all([
    this.prisma.unit.findMany({
      where: listWhere,
      skip: query.skip,
      take: query.limit,
      orderBy: { createdAt: 'desc' },
      include: { site: { select: { siteId: true, siteName: true } } },
    }),
    this.prisma.unit.count({ where: listWhere }),
    // 集計はステータス絞り込みを除いた baseWhere で全件集計
    this.prisma.unit.groupBy({
      by: ['status'],
      where: baseWhere,
      _count: { _all: true },
    }),
  ]);

  // 4ステータスを 0 埋めで初期化してから groupBy 結果を反映
  const statusCounts = { normal: 0, warning: 0, stop: 0, maintenance: 0 };
  for (const g of grouped) {
    if (g.status in statusCounts) {
      statusCounts[g.status as keyof typeof statusCounts] = g._count._all;
    }
  }

  return {
    items,
    total,
    page: query.page,
    limit: query.limit,
    statusCounts,
  };
}
```

注意点:
- `units.service.ts` 冒頭で `UNIT_STATUSES` を import すること（`import { UnitQueryDto, UNIT_STATUSES } from './dto/unit-query.dto';`）。
- `statusCounts` は **keyword/siteId の絞り込みは反映する**が、**ステータス絞り込みとページングは無視した全件集計**。これにより「検索した結果セット全体のステータス内訳」を常に正しく表示できる。
- `groupBy` の `_count` は `{ _all: true }` を使うこと（`status` は not-null なので問題ないが慣例に合わせる）。
- 戻り値の型が変わるので、レスポンス整形を別途行っている箇所が無いか確認（基本そのまま返しているだけのはず）。

### 2. API クライアント — レスポンス型に statusCounts を追加

**ファイル: `apps/web/src/lib/api-client.ts`**（`getUnits`・L236-244）

集計の型を切り出し（ページ側でも再利用する）、レスポンス型に `statusCounts` を追加:
```typescript
// 筐体ステータス集計（4ステータス固定）
export type UnitStatusCounts = {
  normal: number
  warning: number
  stop: number
  maintenance: number
}

// ...
getUnits: (params?: { page?: number; limit?: number; keyword?: string; siteId?: string; status?: string }) => {
  const q = new URLSearchParams()
  if (params?.page) q.set("page", String(params.page))
  if (params?.limit) q.set("limit", String(params.limit))
  if (params?.keyword) q.set("keyword", params.keyword)
  if (params?.siteId) q.set("siteId", params.siteId)
  if (params?.status) q.set("status", params.status)
  return request<{
    items: any[]
    total: number
    page: number
    limit: number
    statusCounts: UnitStatusCounts
  }>(`/admin/units?${q}`)
},
```

### 3. フロント — ページネーションUIとstate管理

**ファイル: `apps/web/src/app/(dashboard)/units/page.tsx`**

#### 3-1. 定数・state追加
```typescript
import { api, ApiClientError, type UnitStatusCounts } from "@/lib/api-client"

const PAGE_SIZE = 20
const DEFAULT_STATUS_COUNTS: UnitStatusCounts = { normal: 0, warning: 0, stop: 0, maintenance: 0 }

// 既存stateに追加
const [page, setPage] = useState(1)
const [statusCounts, setStatusCounts] = useState<UnitStatusCounts>(DEFAULT_STATUS_COUNTS)
```

#### 3-2. `fetchUnits` を page 連動に変更（statusCounts はフォールバック付き・堅牢化3）
```typescript
const fetchUnits = useCallback(async () => {
  setIsLoading(true)
  setError("")
  try {
    const data = await api.getUnits({ page, limit: PAGE_SIZE, keyword: keyword || undefined })
    setUnits(data.items)
    setTotal(data.total)
    // 旧APIとの過渡期に undefined でも落ちないようフォールバック
    setStatusCounts(data.statusCounts ?? DEFAULT_STATUS_COUNTS)

    // 削除等でページが範囲外になった場合は最終ページへ戻す（改善・後述3-6）
    const lastPage = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
    if (page > lastPage) {
      setPage(lastPage)
    }
  } catch (err) {
    setError(err instanceof ApiClientError ? err.message : "筐体一覧の取得に失敗しました")
  } finally {
    setIsLoading(false)
  }
}, [page, keyword])
```
- `useEffect(() => { void fetchUnits() }, [fetchUnits])` はそのままで、`page` 変更時に自動再取得される。

#### 3-3. 検索のページリセット（要修正2・ライブ検索を維持）
既存はキーワード入力1文字ごとにライブ取得される構造（`fetchUnits` が `keyword` 依存）。これを維持しつつ、**入力時に必ず1ページ目へ戻す**ことで「2ページ目で検索語を打つと一瞬 page=2 を取得する」問題を防ぐ。

`Input` の `onChange`（L110-114付近）を変更:
```typescript
onChange={(e) => {
  setKeyword(e.target.value)
  setPage(1)   // 検索語が変わったら常に1ページ目から
}}
```
- これにより 2ページ目で入力 → `keyword` と `page=1` が同時更新 → React のバッチ更新で **1ページ目の検索結果を1回だけ取得**。
- 検索フォームの `onSubmit`（L101-107）は `e.preventDefault()` のみでよい（ライブ検索のため送信時の明示取得は不要。Enterでのページリロード防止が目的）。
- ＜代替案＞ ライブ検索をやめて「送信時のみ検索」にする場合は、`keyword`(入力中) と `appliedKeyword`(確定) を分離し、API へは `appliedKeyword` を渡す。`fetchUnits` 依存も `[page, appliedKeyword]` にする。本指示書は既存UX踏襲のためライブ検索案を採用。

#### 3-4. 集計カードを statusCounts 参照に変更
L70/76/82/88 の `units.filter(...).length` を `statusCounts.xxx` に置き換え:
```typescript
{statusCounts.normal}       // 正常
{statusCounts.warning}      // 警告
{statusCounts.stop}         // 停止
{statusCounts.maintenance}  // 保守中
```

#### 3-5. ページネーションUIを追加
`<Table>` を囲む `<CardContent className="p-0">`（L117-201）の `</Table>` 直後に、ログ一覧と同じ方式で追加:
```typescript
{total > PAGE_SIZE && (
  <div className="flex items-center justify-end gap-3 border-t px-6 py-4">
    <span className="text-sm text-muted-foreground">
      {page} / {Math.max(1, Math.ceil(total / PAGE_SIZE))} ページ（全{total}件）
    </span>
    <div className="flex gap-2">
      <Button
        variant="outline"
        size="sm"
        onClick={() => setPage((p) => Math.max(1, p - 1))}
        disabled={isLoading || page <= 1}
      >
        前へ
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setPage((p) => Math.min(Math.ceil(total / PAGE_SIZE), p + 1))}
        disabled={isLoading || page >= Math.ceil(total / PAGE_SIZE)}
      >
        次へ
      </Button>
    </div>
  </div>
)}
```

#### 3-6. 削除・作成・編集後の整合（範囲外ページの戻し・改善対応）
- `UnitDialog` / `DeleteDialog` の `onSuccess={fetchUnits}` はそのままでOK（現ページを再取得）。
- **現ページ最後の1件を削除すると `3 / 2 ページ` のような不整合表示になり得る**ため、対応を入れる。本指示書では **3-2 の `fetchUnits` 内で `page > lastPage` のとき `setPage(lastPage)` する処理**で吸収する（再取得で正しいページに収束）。これにより削除直後も表示がずれない。

### 4. APIテスト追加（`findAll`）

**ファイル: `apps/api/src/admin/units/units.service.spec.ts`**

既存は `update` のみ。`findAll` 用の `describe` を追加し、`prisma.unit` に `findMany` / `count` / `groupBy` のモックを持つヘルパを用意して以下を固定する:
- **集計は `status` 絞り込みを除外する**: `query.status='normal'` を渡しても `groupBy` の `where` に `status: 'normal'` が**含まれない**こと（`status: { not: 'deleted' }` ベースであること）。一方 `findMany` の `where` には `status: 'normal'` が入ること。
- **keyword/siteId は集計にも反映する**: `groupBy` と `findMany` 双方の `where` に `OR`(keyword) と `siteId` が入ること。
- **`deleted` は一覧・集計から除外**: 既定 `where` が `status: { not: 'deleted' }` であること。また `query.status='deleted'`（バリデーションすり抜けを想定）でも `listWhere.status` が上書きされず `deleted` が除外されたままであること（サービス側二重防御の確認）。
- **`statusCounts` の0埋め**: `groupBy` が一部ステータスしか返さなくても、レスポンスの `statusCounts` は4キー全てを持ち未出現は0であること。

参考: モック例
```typescript
const prisma = {
  unit: {
    findMany: jest.fn().mockResolvedValue([baseUnit]),
    count: jest.fn().mockResolvedValue(1),
    groupBy: jest.fn().mockResolvedValue([{ status: 'normal', _count: { _all: 1 } }]),
  },
};
const service = new UnitsService(prisma as any, {} as any);
```

### 5. API仕様書の更新

**ファイル: `docs/api-specification.md`**

`GET /api/admin/units` のレスポンス例に `statusCounts` を追記する。例:
```jsonc
{
  "items": [ /* ... */ ],
  "total": 42,
  "page": 1,
  "limit": 20,
  "statusCounts": { "normal": 30, "warning": 5, "stop": 4, "maintenance": 3 }
}
```
併せて `status` クエリパラメータの許可値が `normal|warning|stop|maintenance` に限定（`deleted`不可）である旨を明記する。

---

## 動作確認観点
1. 筐体21件以上で2ページ目以降が表示され、1ページ20件で区切られること。
2. 「前へ/次へ」で正しくページ遷移し、最初/最後のページでボタンが無効化されること。
3. **2ページ目で検索語を入力しても1ページ目に戻り**、件数・集計が検索結果に追従すること（page=2の中途取得が起きない）。
4. **集計カードがページに依らず全体（検索スコープ全体）の件数を表示すること**（ページ送りしても数字が変わらない）。
5. 筐体の追加/編集/削除後に一覧・件数・集計が更新されること。**最終ページの最後の1件を削除しても表示ページがずれない**こと。
6. 21件未満ではページネーションUIが出ない（`total > PAGE_SIZE` 条件）こと。
7. **`/api/admin/units?status=deleted` を直接叩いても削除済み筐体が返らない**こと（400 もしくは deleted 除外のまま）。
8. （過渡期想定）`statusCounts` が無いレスポンスでも画面がクラッシュしないこと。

## 影響範囲・リスク
- API変更は `findAll` のレスポンスに `statusCounts` を**追加**するのみ（既存フィールドは不変）。後方互換あり。
- `groupBy` 追加でクエリが1本増えるが、`unit` テーブルは件数が小さく性能影響は軽微。
- フロントは `/units` の1ファイルとAPIクライアント型のみ。他画面への影響なし。

## 変更ファイル一覧
| 区分 | ファイル |
|---|---|
| API | `apps/api/src/admin/units/dto/unit-query.dto.ts`（`status` に `@IsIn` 追加・`UNIT_STATUSES` export） |
| API | `apps/api/src/admin/units/units.service.ts`（`findAll` 改修・`groupBy`集計・status二重防御） |
| API(test) | `apps/api/src/admin/units/units.service.spec.ts`（`findAll` テスト追加） |
| フロント | `apps/web/src/lib/api-client.ts`（`UnitStatusCounts` 型・`getUnits` レスポンス型に `statusCounts` 追加） |
| フロント | `apps/web/src/app/(dashboard)/units/page.tsx`（page state・集計カード・ページネーションUI・検索リセット） |
| ドキュメント | `docs/api-specification.md`（`/api/admin/units` レスポンス例に `statusCounts`・status許可値明記） |

## デプロイ
- API・web 両方のデプロイが必要（網接許可モードで実施）。
- web 先行不要（API は後方互換のため順序依存なし）だが、集計カードを正しく表示するには API デプロイ後に統合される。
</content>
</invoke>
