# Node.js 22.23.4 セキュリティ更新 — 大阪 ECS 再ビルド・再デプロイ手順

作成: 2026-10-23

## 0. 概要

| 項目 | 内容 |
|---|---|
| 目的 | 本番 api / web のコンテナ内 Node.js を **v22.23.4 以上** にする |
| 根拠 | [Node.js October 2026 Security Releases](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases)（2026-10-21 公開。High 4件、うち CVE-2026-111497 は Brotli デコーダーの境界外書き込みによるリモートコード実行） |
| 影響 | `apps/api/Dockerfile`・`apps/web/Dockerfile` とも `node:22-alpine`。現行本番イメージは 2026-08 以前のビルドで 22.23.4 未満 → **両方とも対象** |
| コード変更 | **なし**（Dockerfile も変更不要。`node:22-alpine` タグが 22.23.4 を指すようになったため、`--pull` 付き再ビルドで解消） |
| タスク定義 | **新規リビジョン登録なし**。両 taskdef とも image は `:latest` 参照なので、稼働中リビジョン＋`--force-new-deployment` で反映 |
| DB マイグレーション | なし（api 起動時の `prisma migrate deploy` は差分なしで素通り、`seed-prod.js` は冪等） |
| デプロイ順 | api → web（API 仕様の変更は無いので順序制約はないが、1サービスずつ確認しながら進める） |

### 本番環境（大阪 ap-northeast-3 / アカウント 741448957802）

| リソース | 値 |
|---|---|
| ECS クラスタ / サービス | `sinmirai` / `sinmirai-api`・`sinmirai-web`（Fargate、container 名 `Main`） |
| ECR | `741448957802.dkr.ecr.ap-northeast-3.amazonaws.com/sinmirai/api`・`.../sinmirai/web` |
| ALB HC パス | api TG=`/api/health`、web TG=`/login`（`/` は 307 なので不可） |
| 本番 URL | `https://fhwm.jp` |

> ⚠️ `docs/aws-setup-guide.md` は旧 App Runner 構成の記述のまま。**「ECR push で自動デプロイ」はされない**。本手順の `update-service --force-new-deployment` が必須。

---

## 1. 事前準備

1. **ネットワーク隔離の無いモードで実行する**。隔離セッションでは Docker デーモンにプロキシ（`http.docker.internal:3128`）が注入され、ECR push と web ビルド時の Google Fonts 取得が 400 で失敗する。
2. Docker Desktop を起動し、デーモンが応答することを確認:
   ```bash
   docker version
   ```
3. ディスク空き確認（Docker データは E: へ移設済みだが、念のため）。ビルドキャッシュが肥大していれば `docker builder prune -af` で解放してよい（ユーザーファイルは消えない）。
4. AWS 認証と ECR ログイン:
   ```bash
   aws sts get-caller-identity --query Account --output text   # 741448957802
   aws ecr get-login-password --region ap-northeast-3 \
     | docker login --username AWS --password-stdin 741448957802.dkr.ecr.ap-northeast-3.amazonaws.com
   ```
5. 作業ツリーを本番と同じコミットにする（未追跡の `docs/` は無関係なので残ってよい）:
   ```bash
   cd /e/nagano_projects/shinmirai_backend01
   git status --short -- apps packages    # 何も出ないこと
   git log -1 --oneline                   # 本番デプロイ済みの最新コミット（2026-10-23 時点 5be7b44）
   ```

## 2. 稼働状態の記録（ロールバック用）

**タスク定義リビジョンは絶対に決め打ちしない**（2026-06-22 に `:5` 決め打ちで本番を巻き戻した事故あり）。必ず describe で取得する。

```bash
REGION=ap-northeast-3
CLUSTER=sinmirai

API_TD=$(aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-api \
  --query "services[0].taskDefinition" --output text)
WEB_TD=$(aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-web \
  --query "services[0].taskDefinition" --output text)
echo "api=$API_TD"; echo "web=$WEB_TD"     # 前回実績: api=:8 / web=:1

# 現在の :latest のダイジェスト（ロールバック先）
aws ecr describe-images --region $REGION --repository-name sinmirai/api --image-ids imageTag=latest \
  --query "imageDetails[0].imageDigest" --output text
aws ecr describe-images --region $REGION --repository-name sinmirai/web --image-ids imageTag=latest \
  --query "imageDetails[0].imageDigest" --output text
```

取得した **リビジョン2つ・ダイジェスト2つをメモ**してから先へ進む。
`services[0].taskDefinition` が `None` を返す場合は `--query "services[0].deployments[0].taskDefinition"` を使う。

## 3. api の再ビルド・デプロイ

### 3-1. ビルド（`--pull` 必須）

`--pull` を付けないとローカルにキャッシュされた古い `node:22-alpine` で再ビルドされ、脆弱な Node のままになる。

```bash
ECR=741448957802.dkr.ecr.ap-northeast-3.amazonaws.com

docker build --pull -t sinmirai/api -f apps/api/Dockerfile .
```

### 3-2. ローカル検証（push 前）

```bash
docker run --rm sinmirai/api node -v                                  # v22.23.4 以上
MSYS_NO_PATHCONV=1 docker run --rm --entrypoint sh sinmirai/api \
  -c 'node -e "require(\"@sinmirai/shared\")" && echo shared-ok'      # shared/dist 同梱確認
```

どちらかが期待どおりでなければ **ここで中止**（本番には何も影響していない）。

### 3-3. push とデプロイ

```bash
docker tag sinmirai/api $ECR/sinmirai/api:latest
docker push $ECR/sinmirai/api:latest          # 表示された digest をメモ

aws ecs update-service --region $REGION --cluster $CLUSTER --service sinmirai-api \
  --task-definition "$API_TD" --force-new-deployment \
  --query "service.deployments[0].{td:taskDefinition,state:rolloutState}"

aws ecs wait services-stable --region $REGION --cluster $CLUSTER --services sinmirai-api
```

### 3-4. api の受け入れ確認

```bash
# ① ロールアウト完了・リビジョンが記録値のまま
aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-api \
  --query "services[0].deployments[].{td:taskDefinition,state:rolloutState,running:runningCount}"
#   → 1件のみ、td=記録した API_TD、state=COMPLETED

# ② 稼働タスクのダイジェストが今回 push したものと一致
TASK=$(aws ecs list-tasks --region $REGION --cluster $CLUSTER --service-name sinmirai-api \
  --query "taskArns[0]" --output text)
aws ecs describe-tasks --region $REGION --cluster $CLUSTER --tasks $TASK \
  --query "tasks[0].containers[0].imageDigest" --output text

# ③ ヘルスチェック
curl -s -o /dev/null -w "%{http_code}\n" https://fhwm.jp/api/health    # 200

# ④ ロールバックしていないか（events に "rolling back" / "failed" が無いこと）
aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-api \
  --query "services[0].events[0:5].message"
```

`/api/health` は DB しか見ていないため、200 でも S3 / CloudFront 署名の不具合は検知できない。§5 の機能確認まで行うこと。

## 4. web の再ビルド・デプロイ

### 4-1. ビルド（`--pull` 必須・API URL 焼き込み）

`NEXT_PUBLIC_API_URL` はビルド時に埋め込まれる。**値を間違えると管理画面が API に繋がらなくなる**。

```bash
docker build --pull -t sinmirai/web -f apps/web/Dockerfile \
  --build-arg NEXT_PUBLIC_API_URL=https://fhwm.jp/api .
```

Google Fonts 取得でビルドが失敗する場合は §1-1 のネットワーク隔離を疑う。

### 4-2. ローカル検証

```bash
docker run --rm sinmirai/web node -v     # v22.23.4 以上
```

### 4-3. push とデプロイ

```bash
docker tag sinmirai/web $ECR/sinmirai/web:latest
docker push $ECR/sinmirai/web:latest          # digest をメモ

aws ecs update-service --region $REGION --cluster $CLUSTER --service sinmirai-web \
  --task-definition "$WEB_TD" --force-new-deployment \
  --query "service.deployments[0].{td:taskDefinition,state:rolloutState}"

aws ecs wait services-stable --region $REGION --cluster $CLUSTER --services sinmirai-web
```

### 4-4. web の受け入れ確認

§3-4 の ①②④ を `sinmirai-web` に読み替えて実施し、加えて:

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://fhwm.jp/login   # 200
curl -s -o /dev/null -w "%{http_code}\n" https://fhwm.jp/        # 307（未ログインは /login へ。仕様どおり）
```

## 5. 機能確認（人手）

ブラウザで `https://fhwm.jp` にログイン（ログイン操作は担当者本人が行う）し、以下を確認する。

- [ ] ダッシュボード・筐体一覧が表示される（api と web の疎通）
- [ ] コンテンツ詳細で動画・サムネイルが再生/表示される（CloudFront 署名 URL が生きている）
- [ ] 筐体詳細が開ける・最終通信時刻が更新されている（筐体からの heartbeat が届いている）

## 6. ロールバック

新イメージ起因で不具合が出た場合、§2 で記録したダイジェストを `:latest` に付け直して再デプロイする（タスク定義は触らない）。

```bash
SERVICE=api                      # または web
OLD_DIGEST=sha256:<§2で記録した値>

MANIFEST=$(aws ecr batch-get-image --region $REGION --repository-name sinmirai/$SERVICE \
  --image-ids imageDigest=$OLD_DIGEST --query "images[0].imageManifest" --output text)
aws ecr put-image --region $REGION --repository-name sinmirai/$SERVICE \
  --image-tag latest --image-manifest "$MANIFEST"

aws ecs update-service --region $REGION --cluster $CLUSTER --service sinmirai-$SERVICE \
  --task-definition <§2で記録したリビジョン> --force-new-deployment
```

※ ロールバックすると脆弱な Node に戻る。原因を潰して早期に再実施すること。

## 7. 完了チェック

- [ ] §2 稼働リビジョン・旧ダイジェストを記録した
- [ ] api: `node -v` ≥ v22.23.4 / push / COMPLETED / digest 一致 / `/api/health` 200
- [ ] web: `node -v` ≥ v22.23.4 / push / COMPLETED / digest 一致 / `/login` 200
- [ ] タスク定義リビジョンが §2 の記録値から変わっていない
- [ ] §5 の機能確認
- [ ] 実施日・新ダイジェストを記録（プロジェクトメモ / HANDOFF）
