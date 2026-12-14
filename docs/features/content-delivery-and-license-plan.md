# sinmirai 動画コンテンツ配信・ライセンス管理 — CodeX向け指示書

作成: 2026-06-04 / 作成者: Claude（プラン・指示書担当） / 実装担当: CodeX
対象: バックエンド(NestJS+Prisma) + フロント(Next.js) + AWS インフラ(大阪 ap-northeast-3) + 本番反映

---

## 0. 目的と確定方針（ユーザー合意済み・2026-06-04）

コンテンツ管理は**メタデータCRUDまで実装済み**だが、**動画の実ファイル配信が未実装**。本指示書で以下3機能を実装し、システムを完成させる（完成後にAPI仕様書を更新する）。

| # | 機能 | 確定方針 |
|---|---|---|
| A | 動画ファイルのアップロード | **S3への署名付きURL方式（ブラウザ直アップロード）**。APIはpresigned PUT URLを発行し、完了をコールバックで受けてメタデータ確定 |
| B | 配信用ダウンロードURL | **CloudFront署名付きURL**。筐体向け `GET /api/device/contents` の `downloadUrl` を署名付きに |
| C | ライセンス管理API | 管理画面から筐体の `licenseStatus`/`licenseExpiredAt` を設定できるAPIを追加 |

### 重要な前提
- **実装はCodeX、レビューはClaude**。完了報告はClaudeへ（§完了報告フォーマット）。
- AWSインフラ作業（S3 CORS、IAMタスクロール、CloudFront作成、Secrets）は**CodeXがAWS CLIで実施**（大阪移行手順書 `docs/migration/osaka-migration-plan.md` と同方式）。
- **秘密情報（CloudFront秘密鍵・AWS認証情報）はコード/コミット/ログに含めない**。Secrets Manager管理。
- 新規npmパッケージ追加（`@aws-sdk/*`）は**本指示書で承認**する（§2-0）。

---

## 1. 現状（Claude調査・2026-06-04）

### コード
- コンテンツAPI: list/detail/create/update/delete/assign 実装済み（[contents.controller.ts](../../apps/api/src/admin/contents/contents.controller.ts)）。**アップロード用エンドポイントは無い**。
- メタデータ更新メソッド `updateFileMetadata(contentId, {filePath, fileSize, checksum})` は存在するが**どこからも呼ばれていない**（[contents.service.ts:190](../../apps/api/src/admin/contents/contents.service.ts:190) `TODO(2026-04-06): Phase 2でS3連携`）。
- 筐体配信: `GET /api/device/contents` は `downloadUrl = filePath`（生のS3キー/パス）をそのまま返す（[device.service.ts:101](../../apps/api/src/device/device.service.ts:101) `TODO: Phase 5でCloudFront署名付きURL`）。
- 認証: グローバル `JwtAuthGuard` + `RolesGuard`（[app.module.ts:30](../../apps/api/src/app.module.ts)）。書き込み系は `@Roles('master','editor')` 付与済みの慣習。
- `Content` モデル: `filePath String? / fileSize BigInt? / checksum String? / version Int @default(1)`（[schema.prisma:85](../../apps/api/prisma/schema.prisma)）。`fileSize` はBigIntのためAPI返却時に文字列化している（既存実装に踏襲）。
- `Unit` モデル: `licenseStatus String @default("unknown") / licenseExpiredAt DateTime?`。**これらを更新するAPIは無い**（作成/更新DTOに項目なし）。
- 共通Enum: `packages/shared/src/constants/enums.ts`（`as const` + type パターン）。
- フロント: `apps/web/src/app/(dashboard)/contents/page.tsx` と `contents/[contentId]/page.tsx`、ダイアログは `src/components/dialogs/content-dialog.tsx`、APIは `src/lib/api-client.ts`。

### インフラ（大阪 ap-northeast-3 / アカウント 741448957802）
- **S3バケット作成済み・空**: `sinmirai-contents-741448957802-apne3`（PublicAccessBlock有効・SSE-S3）。**CORS未設定**。
- **コンテンツ配信用CloudFrontは未作成**（OCR_scanのCloudFront `E1J5R9TRD8JFNJ` は別プロジェクト・不可侵）。
- 方式: 自前ALB + Fargate。ECSクラスタ `sinmirai` / サービス `sinmirai-api`,`sinmirai-web`（container名 `Main`, port3000）。
- Secrets Manager（大阪）: `sinmirai/prod/database-url`,`/jwt-secret`,`/admin-initial-password`。execution roleのインラインポリシー `sinmirai-ecs-secrets-read` が**この3 ARN限定**でGetSecretValue許可。
- **APIタスクの「タスクロール」は未確認/未整備の可能性が高い**（現状S3/署名鍵にアクセスする必要がなかったため）。本実装で**タスクロール追加が必須**（§Phase A-3）。
- APIタスク定義 live: `sinmirai-api:4`（`command=null`＝Dockerfile CMDで `migrate deploy && seed && main`）。env: NODE_ENV/CORS_ORIGIN等、secrets参照。
- 本番URL `https://fhwm.jp`。web は `NEXT_PUBLIC_API_URL=https://fhwm.jp/api` をビルド時に焼き込み。

---

## 2. 設計

### 2-0. 依存パッケージ（本指示書で承認）
`apps/api` に追加（pnpm）:
- `@aws-sdk/client-s3` — S3 PutObject/HeadObject
- `@aws-sdk/s3-request-presigner` — presigned PUT URL生成
- `@aws-sdk/cloudfront-signer` — CloudFront署名付きURL生成

> バージョンはNode22互換の最新安定。ローカルとFargateで**認証情報の取得方法が異なる**点に注意（下記）。

### 2-1. 認証情報の解決方針
- **Fargate本番**: タスクロール（IAM Role）の一時クレデンシャルをSDKが自動取得（環境変数のアクセスキーは置かない）。
- **ローカル開発**: `AWS_PROFILE` か `.env.local` の `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`。**`.env`(コミット対象)には実キーを置かない**。`.env.example` には `DUMMY_*` プレースホルダのみ。
- リージョンは `AWS_REGION=ap-northeast-3`。

### 2-2. 環境変数（新規）
| 変数 | 例/値 | 用途 | 配置 |
|---|---|---|---|
| `AWS_REGION` | `ap-northeast-3` | SDK共通 | 通常env |
| `S3_CONTENTS_BUCKET` | `sinmirai-contents-741448957802-apne3` | アップロード先 | 通常env |
| `UPLOAD_URL_EXPIRES_IN` | `900`(秒) | presigned PUT有効期限 | 通常env |
| `MAX_UPLOAD_SIZE_BYTES` | `5368709120`(5GB) | アップロード上限 | 通常env |
| `ALLOWED_VIDEO_MIME` | `video/mp4,video/quicktime` | 許可MIME | 通常env |
| `CLOUDFRONT_CONTENTS_DOMAIN` | `dXXXX.cloudfront.net`（または独自CDNドメイン） | 配信ドメイン | 通常env |
| `CLOUDFRONT_KEY_PAIR_ID` | `K…`（公開鍵ID） | 署名 | 通常env |
| `SIGNED_URL_TTL_SECONDS` | `21600`(6h) | 配信URL有効期限 | 通常env |
| `CLOUDFRONT_PRIVATE_KEY` | PEM秘密鍵 | 署名 | **Secrets Manager** `sinmirai/prod/cloudfront-private-key` |

> `CLOUDFRONT_PRIVATE_KEY` のみ秘密。Secrets参照を追加し、execution roleの `sinmirai-ecs-secrets-read` に**新Secret ARNを追記**すること（§Phase B-4）。

### 2-3. スキーマ変更（`prisma/schema.prisma` ※保護対象・本指示書で承認）
`Content` にアップロード状態を追加（配信可否の判定とUI表示に必要）:
```prisma
model Content {
  // ...既存項目...
  filePath       String?  @map("file_path")     // S3オブジェクトキー（バケット相対）
  fileSize       BigInt?  @map("file_size")
  checksum       String?                         // S3 ETag等
  mimeType       String?  @map("mime_type")      // ★追加: video/mp4 等
  uploadStatus   String   @default("none") @map("upload_status") // ★追加: none|uploading|ready|failed
  version        Int      @default(1)
  // ...
}
```
- `filePath` は**S3キーを格納**する運用に統一（フルURLは入れない）。配信時にCloudFrontドメインと結合して署名。
- マイグレーションは追加カラム（nullable/default付き）のみ＝既存データ非破壊。`prisma migrate dev` で作成し、本番は起動時 `migrate deploy`。

> Unitのライセンスは既存カラム（`licenseStatus`/`licenseExpiredAt`）で足りるためスキーマ変更不要。

### 2-4. Enum追加（`packages/shared/src/constants/enums.ts`）
```ts
/** コンテンツのアップロード状態 */
export const ContentUploadStatus = {
  NONE: 'none', UPLOADING: 'uploading', READY: 'ready', FAILED: 'failed',
} as const;
export type ContentUploadStatus = (typeof ContentUploadStatus)[keyof typeof ContentUploadStatus];

/** 筐体ライセンス状態 */
export const LicenseStatus = {
  VALID: 'valid', EXPIRED: 'expired', SUSPENDED: 'suspended', UNKNOWN: 'unknown',
} as const;
export type LicenseStatus = (typeof LicenseStatus)[keyof typeof LicenseStatus];
```

---

### 【機能A】動画アップロード（S3 / 署名付きURL方式）

#### A-API: StorageService（新規 `src/storage/`）
- `StorageModule`（`@Global()` か必要モジュールでimport）。`StorageService`:
  - `createUploadUrl({ contentId, fileName, contentType, fileSize })` → presigned PUT URL + objectKey
    - **objectKey規約**: `contents/{contentId}/{uuid}.{ext}`（拡張子はMIME/ファイル名から決定）。バージョン別に残すなら `contents/{contentId}/v{version}/{uuid}.{ext}` も可（CodeX判断・報告）。
    - presignは `PutObjectCommand`（`Bucket`,`Key`,`ContentType`）＋ `getSignedUrl`（`expiresIn=UPLOAD_URL_EXPIRES_IN`）。
  - `headObject(objectKey)` → 実在確認＋実サイズ/ETag取得（`HeadObjectCommand`）。
- バリデーション（DTOまたはサービス）:
  - `contentType` は `ALLOWED_VIDEO_MIME` のホワイトリストのみ（不一致400）。
  - `fileSize` は `MAX_UPLOAD_SIZE_BYTES` 以下（超過400／日本語メッセージ）。

#### A-API: エンドポイント（ContentsControllerに追加、`@Roles('master','editor')`）
| メソッド | パス | 内容 |
|---|---|---|
| POST | `/api/admin/contents/:contentId/upload-url` | presigned PUT URL発行。`uploadStatus='uploading'` に更新。Req: `{ fileName, contentType, fileSize }` / Res: `{ uploadUrl, objectKey, expiresIn }` |
| POST | `/api/admin/contents/:contentId/upload-complete` | アップロード確定。Req: `{ objectKey, checksum? }` / 処理: `headObject` で実在＆サイズ確認→`updateFileMetadata` 相当で `filePath=objectKey, fileSize=実サイズ, checksum=ETag or 指定, mimeType, version++, uploadStatus='ready'` 更新 / Res: 更新後コンテンツ |

- `:contentId` 不存在/論理削除は404（既存 `ensureExists` を流用）。
- `upload-complete` で `headObject` が失敗（未アップロード）なら `uploadStatus='failed'` にし400を返す。
- 既存 `updateFileMetadata` を上記要件に合わせて拡張（`mimeType`/`uploadStatus` 反映）。

#### A-3: S3 CORS + IAMタスクロール（AWS作業）
1. **S3バケットCORS**（presigned PUTをブラウザから実行するため必須）:
   ```json
   [{
     "AllowedMethods": ["PUT"],
     "AllowedOrigins": ["https://fhwm.jp", "http://localhost:3000"],
     "AllowedHeaders": ["*"],
     "ExposeHeaders": ["ETag"],
     "MaxAgeSeconds": 3000
   }]
   ```
2. **APIタスクロール**作成/付与（例 `sinmirai-api-task-role`）。タスク定義の `taskRoleArn` に設定（execution roleとは別物）。最小権限ポリシー:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Action": ["s3:PutObject", "s3:GetObject", "s3:HeadObject"],
       "Resource": "arn:aws:s3:::sinmirai-contents-741448957802-apne3/*"
     }]
   }
   ```
   - presign生成自体はクレデンシャルの署名計算のみだが、`headObject`実行と将来のGet/CloudFront連携のため上記を付与。
   - **CloudFront経由配信にすると、署名はAPI側のCloudFront秘密鍵で行うため、配信にS3 GetObject権限は不要**（OACでCloudFrontのみ許可）。`s3:GetObject` はHeadObjectの代替・運用確認用に残す（不要ならCodeX判断で削減）。

#### A-Front: コンテンツ詳細画面に動画アップロードUI
- `contents/[contentId]/page.tsx`（または `content-dialog.tsx`）に「動画ファイルをアップロード」を追加。
- フロー: ファイル選択 → `api-client` で `POST upload-url` → 返却 `uploadUrl` へ **`fetch(uploadUrl, { method:'PUT', headers:{'Content-Type':contentType}, body:file })`**（**APIを経由せずS3へ直PUT**）→ 成功後 `POST upload-complete` → 一覧/詳細再取得。
- 進捗表示（`XMLHttpRequest` の `upload.onprogress` 推奨。`fetch` は進捗取得不可のため大容量は `XMLHttpRequest`）。
- `uploadStatus` をUIに表示（none=未アップロード/uploading/ready/failed）。`ready` のみ配信可能の旨を明示。
- 権限: viewer は操作不可（既存のロール出し分け `canEdit` を踏襲）。

---

### 【機能B】配信用 CloudFront 署名付きURL

#### B-Infra: CloudFrontディストリビューション作成（AWS作業）
1. **CloudFront Distribution** を新規作成。Origin = S3 `sinmirai-contents-741448957802-apne3`、**OAC（Origin Access Control）** で接続。バケットポリシーを**当該CloudFrontのみGet許可**に更新（PublicAccessBlockは維持）。
2. **ビューワーアクセス制限**: ビヘイビアで「制限付き（signed URL/cookie）」を有効化し、**信頼されたキーグループ**を割り当て。
3. **CloudFrontキーペア**: RSA鍵を生成 → 公開鍵をCloudFrontに登録（`CLOUDFRONT_KEY_PAIR_ID` 取得）→ キーグループに追加。**秘密鍵(PEM)はSecrets Manager** `sinmirai/prod/cloudfront-private-key` に格納。
4. 配信ドメイン（`dXXXX.cloudfront.net` または独自）を `CLOUDFRONT_CONTENTS_DOMAIN` に。
   - ※生成した鍵・ポリシー・ディストリビューションID等はClaudeへ報告（**秘密鍵の値は報告に含めない**）。

#### B-API: DeviceServiceで署名付きURL生成
- `StorageService.signContentUrl(objectKey)`（または専用 `CdnSignerService`）:
  - `https://{CLOUDFRONT_CONTENTS_DOMAIN}/{objectKey}` に対し `@aws-sdk/cloudfront-signer` の `getSignedUrl({ url, keyPairId, privateKey, dateLessThan })` で署名。`dateLessThan = now + SIGNED_URL_TTL_SECONDS`。
  - `privateKey` は起動時にSecrets/envから読み込み（毎回Secrets呼び出しはしない）。
- `device.service.getContents`: 下記の**配信ルール**で対象を絞り、`filePath`(=objectKey)があり `uploadStatus='ready'` のもののみ `downloadUrl` を署名付きURLに置換。未アップロード/未readyは配信対象から除外。

#### B-API: 配信ルール（一般／特別の出し分け）★2026-06-04 ユーザー合意
**現状のバグ**: `device.getContents` は `deliveryType` を見ておらず、「その拠点に割り当て済みのコンテンツ」しか返さない（[device.service.ts:78](../../apps/api/src/device/device.service.ts:78)）。このため **`general`（一般動画）でも個別割り当てしない限り全拠点に配信されない**＝「全拠点で視聴可」が成立していない。`general` と `limited` が同挙動になっている。**本実装で必ず修正する。**

正しい配信ルール:
- **`general`（一般動画）= 全拠点に配信**（拠点割り当て不要）
- **`limited`（特別動画）= 割り当てられた拠点のみに配信**（`ContentSiteAssignment` に当該 `siteId` がある物のみ）

```ts
where = {
  isActive: true,
  uploadStatus: 'ready',
  ...(language ? { language } : {}),
  OR: [
    { deliveryType: 'general' },
    { deliveryType: 'limited',
      contentSiteAssignments: { some: { siteId: device.siteId } } },
  ],
}
```
- `device.siteId` が未設定（未activate）の筐体は従来どおり空配列を返す。
- `general` は全拠点配信のため、`device.siteId` の有無に関わらず（activate済みなら）返す。

> ※筐体側はこの署名付きURLを直接ダウンロードに使う。TTLは筐体のダウンロード時間を考慮（6h既定。大容量なら延長可）。

#### B-Front: 管理画面の登録UI出し分け（推奨）
- コンテンツ登録/編集ダイアログで **`deliveryType='general'` のときは拠点選択を不要（非表示/無効）**、**`'limited'` のときは拠点選択を必須**にする。
- `limited` で拠点未選択のまま保存はバリデーションで防ぐ（特別動画なのに配信先0件を避ける）。

---

### 【機能C】ライセンス管理API

#### C-API: UnitsControllerに追加（`@Roles('master','editor')`）
| メソッド | パス | 内容 |
|---|---|---|
| PATCH | `/api/admin/units/:unitId/license` | ライセンス設定。Req: `{ licenseStatus, licenseExpiredAt? }` |

- `UpdateLicenseDto`:
  - `licenseStatus`: `@IsIn(['valid','expired','suspended','unknown'])`（日本語メッセージ）
  - `licenseExpiredAt`: `@IsOptional @IsDateString`（`valid` のとき推奨。未来日チェックは任意）
- `units.service.updateLicense(unitId, dto)`: 既存 `ensureExists` で404確認→`licenseStatus`/`licenseExpiredAt` 更新。
- 既存 `GET /api/admin/units/:unitId` のレスポンスに既に含まれるため取得APIは変更不要。
- 筐体側 `GET /api/device/license-check` は `licenseStatus==='valid'` のみで有効判定（期限超過の自動停止は BUG-008 で解除。詳細は `docs/device-api-specification.md` および `license-expiry-display-only-plan.md`）。

#### C-Front: 筐体詳細画面にライセンス設定UI（任意・推奨）
- `units/[unitId]/page.tsx` に「ライセンス状態」「有効期限」の編集を追加（viewerは不可）。スコープに含めるかはCodeX確認可だが、APIは必須。

---

## 3. 実装手順（フェーズ別）

### Phase 0: 共通
- `packages/shared` に `ContentUploadStatus` / `LicenseStatus` 追加・export。
- `apps/api` に `@aws-sdk/*`（§2-0）を追加。`.env.example` に新env（§2-2）の**ダミー値**を追記。

### Phase A: アップロード
- A-1: `schema.prisma` に `mimeType`/`uploadStatus` 追加→マイグレーション作成（追加のみ・非破壊）。
- A-2: `StorageModule`/`StorageService`（presign + headObject）。Contentsに `upload-url`/`upload-complete` 追加。`updateFileMetadata` 拡張。
- A-3: AWS — S3 CORS設定、APIタスクロール作成＋ポリシー、タスク定義に `taskRoleArn` と新env追加。
- A-4: フロント — 詳細画面にアップロードUI（直PUT＋進捗＋status表示）。

### Phase B: 配信署名付きURL
- B-1: AWS — CloudFront作成（OAC・キーグループ・バケットポリシー）、鍵生成、Secrets登録、execution roleポリシーにSecret ARN追記。
- B-2: API — 署名サービス、`device.getContents` を署名付きURLに。`uploadStatus='ready'` のみ配信。
- B-3: タスク定義に `CLOUDFRONT_*` env と `CLOUDFRONT_PRIVATE_KEY`(secrets)追加。

### Phase C: ライセンス
- C-1: API — `PATCH /units/:unitId/license` + DTO + service。
- C-2: フロント（任意）— 筐体詳細にライセンス編集UI。

### Phase D: 本番反映
- api: イメージ再ビルド→ECR(大阪)push→**新タスク定義リビジョン**（taskRoleArn・新env・新secrets）→`sinmirai-api` 更新。起動時 `migrate deploy` で新カラム適用。
- web: 再ビルド→push→`sinmirai-web` 更新（`NEXT_PUBLIC_API_URL` 据置）。

### Phase E: 検証（§6）

---

## 4. 既知の落とし穴（必ず踏襲）
1. **presigned PUTのCORS**: S3バケットにCORS（PUT/Origin=fhwm.jp,localhost/ExposeHeaders:ETag）を設定しないとブラウザ直PUTが失敗する。
2. **Content-Type整合**: presign生成時の `ContentType` とブラウザPUT時の `Content-Type` ヘッダが**完全一致**しないと署名不一致で403。フロントは必ず同じMIMEを送る。
3. **タスクロール≠execution role**: S3/署名はランタイム＝**タスクロール**の権限。execution role（ECR/Secrets取得用）に足しても効かない。`taskRoleArn` を必ず設定。
4. **CloudFront秘密鍵の取り扱い**: PEMは**Secrets Managerのみ**。コード/コミット/ログ/完了報告に**実値を絶対に出さない**。改行を含むPEMをenv注入する場合の改行保持に注意（Secrets参照が安全）。
5. **OAC + PublicAccessBlock維持**: 署名付きURL運用でもS3はブロックのまま、CloudFrontのみGet許可（バケットポリシー）。S3を公開にしない。
6. **filePathはS3キーで統一**: フルURLを入れない。配信時にドメイン結合＋署名。既存にフルパス的な値が無いか確認（現状空のはず）。
7. **大容量アップロードの進捗**: `fetch` は進捗取得不可。`XMLHttpRequest` で `upload.onprogress`。タイムアウト・中断時は `uploadStatus='failed'` 復帰導線を用意。
8. **配信対象のフィルタ**: `device.getContents` は `uploadStatus='ready'` かつ `filePath` ありに限定。未アップロードのコンテンツを筐体へ配らない。**かつ §機能B「配信ルール」で `general`=全拠点／`limited`=割り当て拠点のみ を必ず実装**（現状は未実装でgeneralが全拠点に出ないバグ）。
9. **BigInt**: `fileSize` は返却時に文字列化する既存方針を維持（JSONシリアライズ対策）。
10. **schema.prisma は保護対象**。変更は本指示書承認範囲（`mimeType`/`uploadStatus` 追加）のみ。`Dockerfile`/`turbo.json`/`.github/*` は変更不可。タスク定義・IAM・CloudFrontはコード外（AWS CLI）で行い、リポジトリのDockerfileは触らない。
11. **web はビルド時にAPI URL焼き込み**。UI追加でも再ビルド必須。web TG HCパス `/login` 据置。

## 5. 完了報告フォーマット（CodeX → Claude）
- 各Phaseの差分要点（新規/変更ファイル一覧）。
- マイグレーションSQLと本番 `migrate deploy` 結果。
- AWS変更点: S3 CORS、タスクロールARN＋ポリシー、CloudFrontディストリビューションID＋ドメイン＋キーペアID、追加Secret名、execution roleポリシー更新。**秘密鍵PEM・AWSキーの実値は記載しない**。
- 新 api/web イメージ digest、タスク定義リビジョン、デプロイ結果。
- §6 検証結果（HTTPコード・実画面・実際の配信確認）。

## 6. 検証（Phase E）
- **アップロード**: 管理画面でmp4を選択→直PUT成功（S3にオブジェクト生成）→`upload-complete` 後 `uploadStatus=ready`、`filePath/fileSize/mimeType/version` 更新。viewerは操作不可。
- **配信**: `GET /api/device/contents`（device_token）で `downloadUrl` がCloudFront署名付きURLになり、**そのURLで実際に動画がダウンロード/再生できる**。署名無し直アクセスは403。TTL超過後403。
- **ライセンス**: `PATCH /units/:unitId/license` で `valid`+期限設定→`GET /units/:unitId` に反映→筐体 `GET /device/license-check` が `licenseValid:true`。期限切れ/`expired`で `false`。viewerは403。※ BUG-008 で期限超過のみでは `false` にならない仕様へ変更（手動 `suspended`/`expired` 時のみ `false`）。
- **権限**: 各mutationで viewer 403 / editor 200・201。
- 実ブラウザ（`https://fhwm.jp`）でアップロード〜筐体配信URL取得まで通し確認。

## 7. Claude のレビュー観点
- presign/直PUT/complete の3段フローが正しく、Content-Type整合・CORS・サイズ/MIME制限が効くか。
- **秘密鍵がコード/ログ/レスポンスに出ていないか**（実コードレビュー）。Secrets参照・PublicAccessBlock維持・OAC構成。
- タスクロール（taskRoleArn）が設定され、最小権限か。execution roleのSecret ARN追記が当該Secret限定か。
- CloudFront署名URLが有効/期限切れで期待通り（403含む）。`uploadStatus=ready` のみ配信。
- ライセンスAPIのバリデーション・404・権限。
- マイグレーションが追加のみ・非破壊で本番起動を壊さないか。
- フロントのロール出し分け（viewer不可）と進捗/失敗ハンドリング。

## 8. スコープ外（今回やらない）
- 動画のトランスコード/サムネイル生成/HLS化（単一ファイル配信のみ）。
- マルチパートアップロード（5GB超や中断再開）。上限内の単一PUTで対応。
- 視聴ログ/再生分析（日次利用回数は既存APIで別途）。
- ライセンスの自動失効バッチ（期限判定は参照時に実施）。

## 9. 確定インフラ値（参照）
- アカウント `741448957802` / リージョン `ap-northeast-3`
- S3 `sinmirai-contents-741448957802-apne3`（作成済み・空・PublicAccessBlock有効）
- ECSクラスタ `sinmirai` / サービス `sinmirai-api`,`sinmirai-web` / container `Main` port3000
- execution role `ecsTaskExecutionRole`（インラインポリシー `sinmirai-ecs-secrets-read`）
- 新Secret（追加）: `sinmirai/prod/cloudfront-private-key`
- 本番URL `https://fhwm.jp` / web API URL `https://fhwm.jp/api`
