# CodeX向け指示書: リフレッシュトークン導入（BUG-003）＋ 筐体更新の拠点検証（BUG-004）

- **作成日**: 2026-06-04
- **作成**: Claude（プラン・指示書担当）
- **実装**: CodeX
- **対象**: `apps/api`（NestJS）＋ `apps/web`（Next.js）
- **本番環境**: 大阪（ap-northeast-3）・自前ALB+Fargate

---

## 0. 背景と根本原因（必読）

### BUG-003: 筐体編集モーダルで「更新する」を押すとログアウトされる
- ユーザー報告: 「筐体編集モーダルで情報を更新するとログアウトされる／拠点が見つからずログアウトされる」
- **真因**: アクセストークン（JWT）の有効期限が **15分**（[`apps/api/src/auth/auth.module.ts`](../../apps/api/src/auth/auth.module.ts) の `expiresIn: 900`）で、**リフレッシュ機構が存在しない**。
- ログアウトはフロント [`apps/web/src/lib/api-client.ts`](../../apps/web/src/lib/api-client.ts) の `request()` が **HTTP 401 を受けたときのみ** 発生する（`clearToken()` ＋ `window.location.href = "/login"`）。
- 再現の流れ:
  1. 一覧表示〜編集ボタン押下まではトークン有効 → 拠点プルダウン（`getSites`）が正常描画される
  2. モーダルで内容確認・選択している間に15分を経過
  3. 「更新する」クリック＝失効後の最初のリクエスト → `PATCH /api/admin/units/:unitId` が 401 → 即ログアウト
- 「拠点が見つからず」はユーザーの誤帰属。`units.service.update` は拠点存在チェックすらしておらず、"拠点が見つからない→401" という経路はコード上存在しない。

### BUG-004: 筐体の作成/更新で不正な拠点IDを渡すと 500 になる（副次）
- `units.service.update` / `create` は `siteId` を検証せず Prisma にそのまま渡す（[`apps/api/src/admin/units/units.service.ts`](../../apps/api/src/admin/units/units.service.ts)）。
- 存在しない拠点IDだと Prisma の外部キー制約違反（P2003）→ `GlobalHttpExceptionFilter` が **500 / INTERNAL_ERROR** として返す。本来は **404（拠点が見つからない）** を返すべき。
- BUG-003 とは別の根本原因。今回あわせて修正する（ユーザー合意済み）。

---

## 1. 設計方針

### 1-1. リフレッシュトークン（正攻法・DB保存＋ローテーション）
- **アクセストークン**: 現状どおり JWT・有効期限 **15分**（変更しない。短命のまま）。
- **リフレッシュトークン**: 不透明なランダム文字列（`crypto.randomBytes(48).toString('hex')` 等）。有効期限 **7日**。DBに **ハッシュ化して保存**（平文保存禁止）。
- **ローテーション**: `/auth/refresh` のたびに、使用した古いリフレッシュトークンを失効させ、新しいアクセス＋リフレッシュのペアを発行する。
- **保存場所（フロント）**: 既存アーキテクチャに合わせ、アクセストークン同様 **localStorage** に保存する。
  - 理由: 既存はアクセストークンを localStorage 保存＋`Authorization: Bearer` 送信。`api`/`web` が別オリジン（大阪のALB構成）のため httpOnly cookie 方式は CORS credentials・`SameSite=None; Secure`・cookie ドメイン調整が必要で変更が大きい。
  - **セキュリティ補足**: localStorage 保存は XSS 耐性が低い（既存のアクセストークンも同様）。将来的な httpOnly cookie 化は別タスクの改善余地として残す（本指示書の対象外）。

### 1-2. 筐体の拠点検証
- `units.service` の `create` / `update` で、`siteId` が指定された場合に拠点の存在（かつ未削除）を検証し、無ければ `NotFoundException('拠点 ${siteId} が見つかりません')`（404）を投げる。

---

## 2. バックエンド実装（apps/api）

### 2-1. Prisma スキーマ追加（要マイグレーション）
> ⚠️ `prisma/schema.prisma` の変更。データ損失リスクは無い（新規テーブル追加のみ）。

[`apps/api/prisma/schema.prisma`](../../apps/api/prisma/schema.prisma) に `RefreshToken` モデルを追加:

```prisma
/// リフレッシュトークン（ハッシュ保存・ローテーション運用）
model RefreshToken {
  id         String    @id @default(uuid())
  adminId    String    @map("admin_id")
  tokenHash  String    @unique @map("token_hash")
  expiresAt  DateTime  @map("expires_at")
  revokedAt  DateTime? @map("revoked_at")
  createdAt  DateTime  @default(now()) @map("created_at")

  admin      Admin     @relation(fields: [adminId], references: [id], onDelete: Cascade)

  @@index([adminId])
  @@map("refresh_tokens")
}
```

`Admin` モデルにリレーションを追加:
```prisma
model Admin {
  // ... 既存フィールド ...
  refreshTokens RefreshToken[]   // ← 追加
  @@map("admins")
}
```

- マイグレーション: ローカルは `./node_modules/.bin/prisma migrate dev --name add_refresh_token`。**本番は `prisma migrate deploy`**（デプロイ手順に組み込む）。

### 2-2. 設定値の外部化
[`apps/api/src/auth/auth.module.ts`](../../apps/api/src/auth/auth.module.ts) の `expiresIn: 900` は維持。リフレッシュ有効期限はサービス内定数 or 環境変数で定義（例: `REFRESH_TOKEN_TTL_DAYS = 7`）。マジックナンバーは定数化すること。

### 2-3. AuthService 拡張（[`apps/api/src/auth/auth.service.ts`](../../apps/api/src/auth/auth.service.ts)）
以下のメソッドを実装する。

1. `login(dto)` の変更:
   - 既存のアクセストークン発行に加え、リフレッシュトークンを発行・DB保存（ハッシュ）。
   - 戻り値に `refresh_token`（平文）を追加。`access_token` / `admin` は現状維持。

2. `refresh(refreshToken: string)` 新規:
   - 受け取った平文トークンをハッシュ化し、`refresh_tokens` から `tokenHash` で検索。
   - 見つからない / `revokedAt != null` / `expiresAt < 現在` のいずれかなら `UnauthorizedException('リフレッシュトークンが無効です')`。
   - 紐づく `admin` を取得し、`isActive` でなければ `UnauthorizedException`。
   - **ローテーション**: 旧トークンに `revokedAt = now` をセット（または削除）。新しいアクセス＋リフレッシュを発行・保存。
   - 戻り値: `{ access_token, refresh_token }`（必要なら `admin` も）。

3. `logout(refreshToken: string)` 新規:
   - 該当トークンを失効（`revokedAt` セット or 削除）。冪等に（存在しなくてもエラーにしない）。

- ハッシュ方式: `crypto.createHash('sha256').update(token).digest('hex')` で十分（リフレッシュトークン自体が高エントロピーのため bcrypt 不要。検索のため決定的ハッシュが必要）。
- 時刻取得に注意（NestJS 実行時の `new Date()` は通常コードでは問題なし。本指示書のワークフロー制約とは無関係）。

### 2-4. DTO 追加（[`apps/api/src/auth/dto/`](../../apps/api/src/auth/dto/)）
- `refresh-token.dto.ts`:
  ```ts
  export class RefreshTokenDto {
    @IsString()
    @IsNotEmpty()
    refresh_token!: string;
  }
  ```
- `forbidNonWhitelisted: true` のため、フロントが送るキー名（`refresh_token`）と DTO のプロパティ名を**一致**させること。

### 2-5. AuthController 拡張（[`apps/api/src/auth/auth.controller.ts`](../../apps/api/src/auth/auth.controller.ts)）
- `POST /auth/refresh` — `@Public()` を付与（アクセストークン不要。リフレッシュトークンで認証）。`RefreshTokenDto` を受け、`authService.refresh()` を呼ぶ。
- `POST /auth/logout` — `@Public()` でも可（リフレッシュトークンを受けて失効）。`RefreshTokenDto` を受け、`authService.logout()` を呼ぶ。
- Swagger デコレータ（`@ApiOperation` 等）も既存に倣って付与。

### 2-6. 筐体の拠点検証（BUG-004・[`apps/api/src/admin/units/units.service.ts`](../../apps/api/src/admin/units/units.service.ts)）
- `private async ensureSiteExists(siteId: string)` を追加: `prisma.site.findUnique({ where: { siteId } })` で取得し、無い or `status === 'deleted'` なら `NotFoundException('拠点 ${siteId} が見つかりません')`。
- `create(dto)`: 先頭で `await this.ensureSiteExists(dto.siteId)`。
- `update(unitId, dto)`: `dto.siteId` が指定されている場合のみ `await this.ensureSiteExists(dto.siteId)`（`undefined` のときはスキップ）。

---

## 3. フロントエンド実装（apps/web）

### 3-1. トークン保管（[`apps/web/src/lib/api-client.ts`](../../apps/web/src/lib/api-client.ts)）
- リフレッシュトークン用のキー（例 `sinmirai_refresh_token`）を localStorage に追加。
- `setToken` を「アクセス＋リフレッシュ両方を保存」する形に拡張（または `setTokens(access, refresh)` を新設）。`clearToken` は両方とアクセス cookie を削除。
- middleware 用 cookie（`sinmirai_token`）の扱いは現状維持（アクセストークンを cookie にも入れている）。**リフレッシュ成功時は新アクセストークンで cookie も更新する**こと（更新漏れがあると middleware と不整合になる）。

### 3-2. 401時の自動リフレッシュ＋リトライ（最重要）
`request()` を以下のロジックに変更:

1. リクエスト送信。
2. **401 のとき**:
   - リフレッシュトークンが無ければ → 従来どおり `clearToken()` ＋ `/login` 遷移。
   - あれば `POST /auth/refresh` を実行（**この refresh 呼び出し自体が 401 を返してもループしないよう、refresh は自動リフレッシュ対象から除外**する）。
     - 成功 → 新トークンを保存（cookie も更新）→ **元のリクエストを新アクセストークンで1回だけ再送**。
     - 失敗 → `clearToken()` ＋ `/login` 遷移。
3. **多重リフレッシュ防止（single-flight）**: 同時に複数リクエストが 401 になった場合、リフレッシュ処理は1回だけ走らせ、進行中の Promise を共有する（モジュールスコープに `let refreshing: Promise<...> | null` を保持し、完了後 `null` に戻す）。
4. 無限ループ防止: 再送は **1回のみ**。再送後も 401 ならログアウト。

### 3-3. ログイン保存（[`apps/web/src/lib/auth-context.tsx`](../../apps/web/src/lib/auth-context.tsx)）
- `login()` で `data.refresh_token` も保存する（`setTokens`）。
- `logout()` で、可能なら `POST /auth/logout`（保存中のリフレッシュトークンを送る）を呼んでサーバ側も失効させてから、ローカルをクリアする。失敗は握りつぶしてよい（ローカルクリアは必ず実行）。

### 3-4. 型（[`apps/web/src/lib/api-client.ts`](../../apps/web/src/lib/api-client.ts) の `api.login` 戻り型）
- `login` の戻り型に `refresh_token: string` を追加。`refresh` / `logout` 用の関数も `api` に追加。

---

## 4. デプロイ順序（重要）

**API先行 → web** の順でデプロイする。
- API先行が安全な理由: 新エンドポイント `/auth/refresh`・`/auth/logout` と login の `refresh_token` 追加は、旧 web から見ると「未使用の追加」。旧 web は 15分失効のまま（現状維持＝悪化しない）。
- 逆順（web先行）だと、新 web が旧 API の存在しない `/auth/refresh` を叩いて 404 → リフレッシュ失敗扱いでログアウト（現状と同等で悪化はしないが、改善も効かない）。
- **マイグレーション（`refresh_tokens` テーブル作成）は API デプロイ前に `prisma migrate deploy` で適用**すること。

---

## 5. 検証手順（自動テスト基盤が無いため手動）

> API・web ともに自動テスト基盤（`.spec.ts` / E2E）が未整備。手動検証で代替する（[`~/.claude/guides/bug-fix.md`](../../) の例外運用に準拠）。CodeX は将来的なテスト基盤整備の要否を完了報告に記載すること。

### BUG-003（リフレッシュ）
1. ログイン後、`localStorage` にアクセス・リフレッシュ両トークンが保存されることを確認。
2. **アクセストークン失効の擬似再現**: localStorage のアクセストークンを手で壊す（不正値に書き換え）→ 任意の画面操作（一覧再取得や筐体更新）を実行 → **ログアウトされず**、裏で `/auth/refresh` が走り（DevTools Network）、新トークンで処理が成功することを確認。
3. **筐体編集モーダルでの本来の再現**: 編集モーダルを開いた状態で（手動でアクセストークンを失効させてから）「更新する」→ ログアウトされず更新成功。
4. リフレッシュトークンも失効/不正な場合 → `/login` に遷移（正しくログアウト）。
5. ローテーション確認: `/auth/refresh` 後、旧リフレッシュトークンで再度 refresh すると 401（失効済み）。
6. ログアウト → `/auth/logout` 後、そのリフレッシュトークンで refresh すると 401。

### BUG-004（拠点検証）
1. Swagger or curl で `PATCH /api/admin/units/:unitId` に存在しない `siteId` を送る → **404 / 「拠点 ... が見つかりません」**（500 でないこと）。
2. `POST /api/admin/units` でも同様に 404。
3. 正常な `siteId` での作成/更新は従来どおり成功。

---

## 6. BUGS.md 記録（実装後）

[`BUGS.md`](../../BUGS.md) に **BUG-003** と **BUG-004** を追記する（IDは現行最大が BUG-002 のため +1, +2）。テンプレートは [`~/.claude/guides/bug-fix.md`](../../) 準拠。症状・原因・修正コミット・変更ファイル・手動再現手順・再発防止策を記載。

- BUG-003 再発防止策: アクセストークンは短命のまま、401時の自動リフレッシュ＋ローテーションで「正規セッション中の不意のログアウト」を構造的に解消。
- BUG-004 再発防止策: `ensureSiteExists` により不正拠点IDが 404 で早期に弾かれ、FK制約違反（500）が構造的に発生しない。

---

## 7. コミット分割（CLAUDE.md Git運用準拠）

論理単位で分割を推奨:
1. `[feat] リフレッシュトークン機構を追加（schema/auth API） (BUG-003)`
2. `[feat] 401時に自動リフレッシュ＋リトライするようフロントを改修 (BUG-003)`
3. `[fix] 筐体作成/更新で拠点IDの存在を検証し404を返す (BUG-004)`
4. `[docs] BUGS.md に BUG-003/004 を追記`

各コミットメッセージは日本語・`[種別] 変更内容` 形式。
</content>
</invoke>
