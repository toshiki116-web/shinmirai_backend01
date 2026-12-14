# 拠点詳細画面から筐体を登録できるようにする — 実装指示書

## 背景・課題

- 筐体（ユニット）の登録は現在 **筐体管理画面（`/units`）の「筐体を追加」ボタンからのみ** 可能。
- 拠点詳細画面（`/sites/[siteId]`）の「配下の筐体」カードは**表示専用**で、追加導線が無い。
- 運用上は「この拠点に筐体を増やす」という文脈で作業することが多く、わざわざ筐体管理画面へ移動して所属拠点を選び直すのは手間で分かりにくい。

## ゴール

拠点詳細画面の「配下の筐体」から、**その拠点に紐づく筐体を直接登録できる**ようにする。

## 重要：スコープ（バックエンド変更なし）

- API `POST /admin/units`（`api.createUnit({ siteId, unitName, connectionMode })`）は **siteId 必須で既に実装済み**。
- 本対応は **フロントエンドのみ**。Prisma / NestJS / API スキーマの変更は**一切不要**。
- 既存の筐体管理画面からの登録フローは**完全に温存**する（挙動を変えない）。

## 改修対象ファイル（2ファイル）

1. `apps/web/src/components/dialogs/unit-dialog.tsx`
2. `apps/web/src/app/(dashboard)/sites/[siteId]/page.tsx`

---

## 仕様詳細

### 1. UnitDialog に「拠点固定モード」を追加

**目的**: 拠点詳細から開いたときは、所属拠点をその拠点に固定し、変更不可にする。

#### Props 追加

```ts
type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  unit?: Unit | null
  defaultSiteId?: string     // ★追加：拠点固定モード（指定時、所属拠点はこの拠点に固定）
  defaultSiteName?: string   // ★追加：固定表示する拠点名（呼び出し側が保持する正確な名前を渡す）
  onSuccess: () => void
}
```

> **P2b 対策（拠点名の表示元）**：拠点名を `getSites({ limit: 100 })` の結果から `find` するのは、拠点数が100件を超えたり並び順次第で対象拠点が結果に含まれない場合に拠点名を表示できず ID フォールバックになる（受け入れ条件2を満たせない）。
> 拠点詳細画面側は既に正確な `site.siteName` / `site.siteId` を保持しているので、**`defaultSiteName` を prop で渡して直接表示する**。`sites.find` には依存しない。

#### 初期値ロジック

`useEffect` 内の siteId 初期化を以下に変更する（編集時は従来通り unit の siteId 優先）。

```ts
setSiteId(unit?.siteId ?? defaultSiteId ?? "")
```

**P2a 対策（依存配列）**：`useEffect`（`unit-dialog.tsx:54`）の依存配列に `defaultSiteId` を追加し `[open, unit, defaultSiteId]` にする。同じ UnitDialog インスタンスで対象拠点が変わるケース（拠点を跨いだ再オープン）でも初期値が正しく更新されるようにするため。

#### 所属拠点フィールドの表示分岐

`defaultSiteId` が指定され **かつ新規登録時（!isEdit）** のときは、ドロップダウンではなく**読み取り専用テキスト**で拠点を表示する。

- 表示内容：拠点名（拠点ID）。例：`渋谷店（LOC-0003）`
- 拠点名は **prop で受け取った `defaultSiteName` を直接表示**する（`sites.find` には依存しない＝P2b 対策）。`defaultSiteName` が未指定の場合のみ `defaultSiteId` をそのまま表示してフォールバックする。
- スタイルは PC UUID 表示欄（`unit-dialog.tsx:172-179` 付近の readonly 表示）に合わせる（`bg-muted/50` のボックス）。

```tsx
{defaultSiteId && !isEdit ? (
  <div className="space-y-2">
    <Label>所属拠点</Label>
    <p className="rounded-md border border-input bg-muted/50 px-3 py-2 text-sm">
      {defaultSiteName ? `${defaultSiteName}（${defaultSiteId}）` : defaultSiteId}
    </p>
  </div>
) : (
  // 既存の <select id="unit-site"> ブロックをそのまま
)}
```

- 送信時は `siteId` state を使うため、ロジック（`handleSubmit`）は変更不要。

#### P1 対策：トークン表示中はどの閉じ方でも onSuccess() を呼ぶ

現状のトークン表示分岐（`unit-dialog.tsx:98-127`）では、`Dialog` の `onOpenChange` が親の setter（`onOpenChange`）に直結している。
そのため「閉じる」ボタン（`line 119`）では `onSuccess()` が呼ばれるが、**右上 X / Esc / オーバーレイ外側クリック**で閉じた場合は `onSuccess()`（＝`fetchSite`）が走らず、登録した筐体が一覧・統計に反映されない（受け入れ条件3を満たせない）。

トークン表示分岐内で**閉じる経路を一本化**し、どのクローズ操作でも必ず `onSuccess()` を呼ぶようにする。

```tsx
if (deviceToken) {
  const handleClose = () => {
    onOpenChange(false)
    onSuccess()
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose() }}>
      <DialogContent className="sm:max-w-[480px]">
        {/* ...トークン表示は既存のまま... */}
        <DialogFooter>
          <Button onClick={handleClose}>閉じる</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
```

- これにより X / Esc / overlay / 「閉じる」ボタンのすべてで `fetchSite()` が走る。
- `onSuccess()` が二重に呼ばれないよう、`handleClose` は `onOpenChange(false)` と `onSuccess()` を1回ずつ呼ぶ実装に統一する（`onOpenChange` ラッパーは `v === false` のときだけ `handleClose` を呼ぶ）。

> 注意：`defaultSiteId` を指定しない既存呼び出し（筐体管理画面）は、従来通りドロップダウン選択になる。後方互換を必ず維持すること。

### 2. 拠点詳細画面に追加導線を設置

`apps/web/src/app/(dashboard)/sites/[siteId]/page.tsx`

#### state 追加

```ts
const [createUnitOpen, setCreateUnitOpen] = useState(false)
```

（既存の `canEdit`, `fetchSite` をそのまま利用する）

#### A. 「配下の筐体」カードヘッダーに追加ボタン

`CardHeader`（`page.tsx:152` 付近）を `CardTitle` とボタンの横並びに変更し、`canEdit` のときだけ「筐体を追加」ボタンを表示する。

```tsx
<CardHeader className="flex flex-row items-center justify-between">
  <CardTitle className="text-base">配下の筐体</CardTitle>
  {canEdit && (
    <Button size="sm" onClick={() => setCreateUnitOpen(true)}>
      <Plus className="mr-2 h-4 w-4" />
      筐体を追加
    </Button>
  )}
</CardHeader>
```

- `Plus` アイコンは `lucide-react` から import 追加（既存の import 行 `ArrowLeft, Pencil, Trash2, Box` に `Plus` を足す）。

#### B. 空状態（筐体ゼロ件）のインラインCTA

現状「配下の筐体がありません」のみの空状態（`page.tsx:168-173` 付近）に、`canEdit` のとき**追加ボタンを併記**して初回登録の導線を太くする。

**P3 対策（文字色）**：親 `TableCell` の `text-muted-foreground` を継承するとボタン（`variant="outline"`）の文字まで薄く見える。
muted は空状態の説明文だけに付け、ボタンには `text-foreground` を明示する。

```tsx
<TableCell colSpan={6} className="py-8 text-center">
  <p className="text-muted-foreground">配下の筐体がありません</p>
  {canEdit && (
    <Button size="sm" variant="outline" className="mt-3 text-foreground" onClick={() => setCreateUnitOpen(true)}>
      <Plus className="mr-2 h-4 w-4" />
      筐体を追加
    </Button>
  )}
</TableCell>
```

#### C. UnitDialog の設置

既存の `SiteDialog` / `DeleteDialog`（`canEdit &&` ブロック内）に UnitDialog を追加する。

```tsx
<UnitDialog
  open={createUnitOpen}
  onOpenChange={setCreateUnitOpen}
  defaultSiteId={site.siteId}
  defaultSiteName={site.siteName}
  onSuccess={fetchSite}
/>
```

- import 追加：`import { UnitDialog } from "@/components/dialogs/unit-dialog"`
- 登録成功後は `fetchSite()` で配下の筐体一覧と統計（筐体数）が再取得・更新される。

---

## 受け入れ条件（動作確認）

1. **権限**：master / editor のときだけ「筐体を追加」ボタンが表示される（viewer では非表示）。`canEdit` を必ず噛ませる。
2. 拠点詳細（例 `/sites/LOC-0003`）の「筐体を追加」を押すと UnitDialog が開き、**所属拠点がその拠点名で固定表示**（読み取り専用・ドロップダウンではない）になっている。
3. 筐体名を入力して「追加する」→ 登録成功 → **デバイストークン表示** → 閉じると一覧と統計（筐体数）が即更新される。
   - **P1 検証**：トークン表示中に「閉じる」ボタンだけでなく、**右上 X / Esc / オーバーレイ外側クリック**で閉じた場合も一覧・統計が更新されること（どの経路でも `onSuccess` が走る）。
4. 登録された筐体の `siteId` が**その拠点になっている**（誤って別拠点に登録されない）。
5. 配下の筐体がゼロ件の拠点でも、空状態のCTAから登録できる。
6. **回帰確認**：筐体管理画面（`/units`）の「筐体を追加」は従来通り**拠点ドロップダウン選択**で動作する（後方互換が壊れていない）。
7. 筐体管理画面・拠点詳細画面どちらの「編集」も従来通り動作する（編集時は `defaultSiteId` の影響を受けない）。

## 補足・留意点

- 本対応はUIの導線追加であり、データモデル・API契約は不変。デプロイは web のみで完結する。
- `forbidNonWhitelisted` 等のAPI側バリデーション影響は無し（送信ペイロードは既存 createUnit と同一）。
