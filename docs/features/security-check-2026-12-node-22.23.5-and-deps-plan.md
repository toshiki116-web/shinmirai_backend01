# Node.js 22.23.5 更新と npm 依存の脆弱性対応 — 実装指示書・デプロイ手順

作成: 2026-12-07 ／ 改訂: 2026-12-07（レビュー1回目 P1×2・P2×3、2回目 P1×2・P2×2、3回目 P1×2・P2×1、4回目 P1×2・P2×1、5回目 P1×1・P2×1、6回目 P1×2、7回目 P1×1・P2×1、8回目 P1×1 を反映）

> **実装者への原則**: この指示書に書かれていない依存の追加・バージョン更新・ファイル変更をしない。迷ったら最小を選び、判断を指示書作成者に差し戻す。

---

## 0. 概要

| 項目 | 内容 |
|---|---|
| 根拠 | **2026-12-07 の `/security-check`（配布先用）の結果**: P0 0件・P1 0件・P2 17件（`node` 22.23.4 で11件、`pnpm-lock.yaml` で6件） |
| 目的 | P2 17件のうち **16件を解消**する。残る1件（glob 7.2.3）はリスク受容として記録する |
| 変更ファイル | `apps/api/Dockerfile`・`apps/web/Dockerfile`・`.security/stack.yml`・`pnpm-workspace.yaml`・`pnpm-lock.yaml` の **5ファイルだけ** |
| アプリコードの変更 | **なし** |
| DB マイグレーション | なし。そのため、イメージを戻すだけでロールバックできる |
| タスク定義 | 新しいリビジョンは登録しない（image は `:latest` を参照。**稼働中のリビジョン**と `--force-new-deployment` で反映する） |
| ブランチ | `origin/main`（2026-12-07 時点 `162909d`）から `fix/security-check-2026-12` を切る |
| デプロイ手順 | 本書 §5 に**全コマンドを載せる**（旧手順 `node-22.23.4-security-redeploy.md` は Git 未追跡のため参照しない） |

### 進め方と、止める条件

```
§2 実装（CodeX）→ §3 レビュー → §4 候補コミットでの /security-check（止める条件）→ §5-1〜5-8 本番デプロイ → §5-9 PR マージと、マージ後の main の確認 → §6 完了条件
```

---

## 1. 事実関係（実施前に確認したこと）

### 1-1. Node.js ランタイム（2026-12-07 のスキャンで11件・すべて P2・影響あり）

- 【確認済】`apps/api/Dockerfile`・`apps/web/Dockerfile` とも、builder と runner の両方のステージが `FROM node:22.23.4-alpine`（計4行）。
- 【確認済】`.security/stack.yml` は `runtimes.node: "22.23.4"` と申告している。
- 【確認済】Node.js v22.23.5 は 2026-11-11 に公開済み（nodejs.org の `dist/index.json`）。Docker Hub の `node:22.23.5-alpine` タグもある（HTTP 200）。
- 原典: https://nodejs.org/en/blog/vulnerability/november-2026-security-releases

**本番での該当性**（判断の根拠を残すための表。**該当するかどうかにかかわらず、全件を 22.23.5 で解消する**）

本番の使い方として確認したこと:
- 【確認済】api は `apps/api/src/main.ts` で `app.listen(port)` を呼び、平文の HTTP で待ち受ける（`httpsOptions` なし）。TLS は ALB が終端する。
- 【確認済】api の `apps/api/src` には `http2`・`zlib`・`compression`・`fs.watch`・`*_PROXY` の使用がない（grep で0件）。
- 【確認済】api と web の Dockerfile の `CMD` に `--permission` はない。

| CVE | 概要（公開アドバイザリの題名から） | 本番での該当性 | 根拠 |
|---|---|---|---|
| CVE-2026-106071 | Permission Model のワイルドカード検索で、ファイルシステムの権限を与えすぎる | 該当しない見込み | `--permission` を使っていない【確認済】 |
| CVE-2026-123829 | 再帰的な fs.watch で、権限で拒否された配下の名前が漏れる | 該当しない見込み | Permission Model と fs.watch を使っていない【確認済（api）】 |
| CVE-2026-123862 | zlib の `params()` と `destroy()` で、捕捉できない例外が起きる | **未確認** | api は使っていない【確認済】。web（Next.js standalone）は応答の圧縮に zlib を使う可能性がある【推定】 |
| CVE-2026-123864 | HTTPS で長さ0の TLS 書き込みにより、サーバーのヒープがリクエストに混入する | 該当しない見込み | Node は HTTPS サーバーになっていない。TLS は ALB が終端する【確認済（api）／推定（web）】 |
| CVE-2026-123865 | HTTP/2 で、接続を閉じる途中のプロトコルエラーのあとセッションが片付かない | 該当しない見込み | http2 を使っていない【確認済（api）】 |
| CVE-2026-123866 | HTTP/2 のストリーム終了時に、解放済みのメモリを相手に送ることがある | 該当しない見込み | 同上 |
| CVE-2026-123867 | SNI ごとのクライアント CA 指定が既定 CA に戻り、mTLS の認可を迂回される | 該当しない見込み | Node は TLS サーバーになっていない |
| CVE-2026-123871 | プロキシの認証情報がエラーメッセージに出る | **未確認** | コードでは使っていない。タスク定義の環境変数にプロキシ設定があるかは未確認 |
| CVE-2026-123872 | TLS 1.2 の再ネゴシエーションで servername を変えられ、クライアント証明書認証を迂回される | 該当しない見込み | Node は TLS サーバーになっていない |
| CVE-2026-123875 | HTTP/2 の `respondWithFile()` を中断するとサーバーが落ちる | 該当しない見込み | http2 を使っていない【確認済（api）】 |
| CVE-2026-123877 | https.Agent で TLS セッションを使い回すと、証明書の検証を迂回される | **該当しうる** | api は AWS SDK（S3 など）で外向きの HTTPS を使う【推定】 |

> 該当性は題名と本番の構成から判断したもの。アドバイザリ本文の影響条件までは照合していない。

### 1-2. npm 依存（すべて開発・ビルドで使う依存。2026-12-07 のスキャンで6件）

| パッケージ@今の版 | CVE | 依存元（lockfile で確認済） | 修正版（npm への公開を確認済） |
|---|---|---|---|
| cross-spawn@7.0.6 | CVE-2026-137197 / -137198 / -137199（Windows でだけ起きるコマンドや引数の注入） | eslint@9・eslint@10、execa@5（jest-changed-files、@dotenvx/dotenvx ← shadcn）、execa@9（shadcn） | 7.1.1 以上（7.1.2 まで公開済み） |
| terser@5.51.2 | CVE-2026-140012（ソースマップの sourcesContent から元のソースが漏れる） | terser-webpack-plugin@5.6.1 ← webpack@5.106.2 ← @nestjs/cli・fork-ts-checker-webpack-plugin | 5.51.3 以上 |
| minimatch@11.0.9 | CVE-2026-141514（共有キャッシュで proto キーが重み付けを迂回する） | eslint@10、@typescript-eslint/typescript-estree、@ts-morph/common、@eslint/config-array@0.23、glob@14 | 11.0.10 |
| glob@7.2.3 | CVE-2026-144291（root/cwd に波括弧があると、絶対パスの ignore が効かない） | jest@29 系（@jest/reporters・jest-config・jest-runtime）、test-exclude@6 | 14.0.6 だけ（7系の修正版はない） |

- 【確認済】api のイメージは、runner ステージで builder の `/app` を丸ごとコピーする。そのため、上の開発依存も **api のイメージに入っている**。ただし本番の起動コマンド（`prisma migrate deploy` / `seed-prod.js` / `node dist/main`）からは呼ばれない。web のイメージは standalone の出力だけをコピーするので、これらは入っていない。
- 【確認済】`pnpm-workspace.yaml` には、すでに `minimatch@10: ^11.0.9` と `glob@13: ^14.0.6` の override がある（2026-11 の対応）。
- 【確認済】`pnpm-lock.yaml` の先頭（7行目〜）にも `overrides:` が記録されている。そのため、override を変えると lockfile のこの節も変わる。

### 1-3. glob 7.2.3 を今回直さない理由（リスク受容）

- 修正版は 14.0.6 にしかない。glob 7 から 14 では API が変わっている（コールバック形式から Promise 形式）ので、override で上書きすると jest が壊れる。
- jest 30 に上げると `jest-config@30` は `glob ^13` を要求する【確認済】。そうなれば既存の `glob@13` override が効く見込みはある。ただし jest の更新は ts-jest やテスト設定に波及するので、**本タスクでは扱わない**（§8）。
- 【推定】この脆弱性が起きるのは、root/cwd のパスに波括弧があるときだけ。jest を実行するパス（`E:\nagano_projects\shinmirai_backend01` やコンテナ内の `/app`）に波括弧はない。また、jest は本番では実行されない。

---

## 2. 実装（CodeX 担当）

### 2-1. Node.js を 22.23.5 に固定する

**`apps/api/Dockerfile`・`apps/web/Dockerfile`**: `node:22.23.4-alpine` を `node:22.23.5-alpine` に置き換える（各ファイル2箇所、計4箇所）。ほかの行は変えない。

**`.security/stack.yml`**: 次のとおりにする（コメント行も直す）。

```yaml
# 本番の版（2026-12 の Node.js 22.23.5 更新で Dockerfile を固定。api / web とも同じ）
runtimes:
  node: "22.23.5"
os: linux
```

> ⚠️ stack.yml は「本番で動いている版」の申告。**本番デプロイ（§5）が終わるまで main にマージしない**。

### 2-2. npm 依存を overrides で修正版に上書きする

**`pnpm-workspace.yaml` の `overrides:`** の末尾（`minimatch@10` の行の周り）を次のとおりにする。**既存の `minimatch@10` の値は `^11.0.10` に更新**し、新しく3行を足す。

```yaml
  # minimatch: @ts-morph/common@0.27（shadcn 経由）と glob@13 が ^10 を要求（CVE-2026-118764, 修正 11.0.1）。開発時のみ使用
  # 2026-12: 11.0.9 に CVE-2026-141514（修正 11.0.10）が出たため下限を引き上げ
  minimatch@10: ^11.0.10
  # 以下は 2026-12 security-check への対処。いずれも開発・ビルド時のみの依存
  # cross-spawn: eslint / execa が ^7 を要求（CVE-2026-137197/137198/137199 Windows でのコマンド・引数注入, 修正 7.1.1）
  cross-spawn@7: ^7.1.1
  # terser: webpack → terser-webpack-plugin 経由（CVE-2026-140012 sourcesContent 漏えい, 修正 5.51.3）
  terser@5: ^5.51.3
  # minimatch: eslint@10 / typescript-estree / glob@14 などが ^11 を要求（CVE-2026-141514, 修正 11.0.10）
  minimatch@11: ^11.0.10
  # glob@7.2.3（jest@29 経由, CVE-2026-144291）は修正版が 14 系だけで API 非互換のため上書きしない。
  # root/cwd に波括弧を含むパスでのみ発生・本番非実行のためリスク受容。jest 30 移行時に再評価する
```

- `minimatch@3.1.5`（eslint@9 系・glob@7 経由）は、今回のスキャンで検出されていないので触らない。
- selector の書き方（`パッケージ@メジャー`）は、既存の `glob@13`・`minimatch@10` に合わせる。

### 2-3. lockfile の更新

PATH 上の node は v0.10 系なので、fnm 配下の Node を PATH の先頭に入れてから実行する。**pnpm は Dockerfile と同じ 11.5.0** を corepack で使う（ローカルの Node は 22.23.4 のままでよい）。

```bash
export PATH="$APPDATA/fnm/node-versions/v22.23.4/installation:$PATH"
corepack pnpm@11.5.0 install
```

**認める差分**（`git diff pnpm-lock.yaml` の**全体**を目で見て、これ以外の変更があればコミットせずに差し戻す）:

1. 先頭の `overrides:` 節: `minimatch@10` の値の変更と、`cross-spawn@7`・`terser@5`・`minimatch@11` の追加
2. `packages:` 節と `snapshots:` 節: `cross-spawn` 7.0.6 → 7.1.x、`terser` 5.51.2 → 5.51.x（5.51.3 以上）、`minimatch` 11.0.9 → 11.0.10 の本体（版・integrity）
3. `snapshots:` 節の依存の参照（例: `terser-webpack-plugin@5.6.1` の下の `terser: 5.51.2` → `terser: 5.51.x`）

**機械で確認すること**（3つとも合格すること）:

```bash
# ① 古い版が、本体（キー）にも参照（"name: 版"）にも残っていない → 0行
grep -nE "(cross-spawn(@|: )7\.0\.6|terser(@|: )5\.51\.2|minimatch(@|: )11\.0\.9)\b" pnpm-lock.yaml

# ② 3つ以外のパッケージの版が動いていない
#    （差分のうち、本体のキー行・参照行に現れるパッケージ名の一覧。cross-spawn / terser / minimatch だけが出ること）
git diff -U0 pnpm-lock.yaml | grep -E '^[+-] ' | grep -vE '^[+-]\s*(#|resolution:|integrity)' \
  | sed -E "s/^[+-] +'?(@?[^@:' ]+).*/\1/" | sort -u

# ③ Dockerfile と同じ条件で、設定と lockfile が食い違っていない
corepack pnpm@11.5.0 install --frozen-lockfile
```

②で `overrides` の行の selector（`cross-spawn@7` など）は、名前の部分（`cross-spawn` など）として出る。ほかの名前が出たら、その差分を見て理由を報告する。

### 2-4. 検証（コミットの前）

```bash
cd apps/api
./node_modules/.bin/prisma validate
./node_modules/.bin/prisma generate
./node_modules/.bin/nest build
./node_modules/.bin/jest                 # 前回の実績は75件すべて成功。件数が減っていないこと
cd ../web
./node_modules/.bin/eslint .             # cross-spawn / minimatch の上書き後も lint が動くこと
./node_modules/.bin/next build           # アプリの回帰確認（下の注を参照）
```

- **`next build` の目的は web アプリの回帰確認だけ**。Next.js 16 の `next build` は、既定で Turbopack を使う。そのため、`webpack → terser-webpack-plugin → terser` の経路は通らない。**terser が修正版になったことは §2-3 ①と、lockfile の依存の経路**（`terser-webpack-plugin@5.6.1(webpack@5.106.2)` の下の `terser:` の版）で確認する。
- `nest build` も既定は tsc でビルドするので、webpack の経路の確認にはならない。
- 失敗したら、その override だけを外して原因を報告する（別の版や別の手段に勝手に切り替えない）。**override を外した場合、§4 の止める条件に当たるので、本番デプロイには進まない**。

### 2-5. コミット

1コミットにまとめる（stack.yml を含む。マージの時期は §2-1 の注意を守る）。

```
[fix] Node.js 22.23.5 への更新と npm 依存の脆弱性を解消（2026-12 security-check）

- Dockerfile（api/web）のベースイメージを node:22.23.5-alpine に固定（Node.js November 2026 Security Releases 11件）
- pnpm overrides で cross-spawn ^7.1.1 / terser ^5.51.3 / minimatch ^11.0.10 に上書き（5件）
- glob@7.2.3（jest@29 経由）は修正版が 14 系のみで API 非互換のためリスク受容（コメントで記録）
```

---

## 3. 完了報告に含めること（レビューで確認する）

- [ ] コミットの **SHA**（以降の §4・§5 はこの SHA だけを対象にする）
- [ ] 変更ファイルが §0 の5ファイルだけ（`git show --stat <SHA>`）
- [ ] §2-3 の①②③の出力と、`git diff pnpm-lock.yaml` の全体を見た結果（認める差分の 1〜3 以外がないこと）
- [ ] lockfile での terser の依存の経路: `terser-webpack-plugin@5.6.1(webpack@5.106.2)` の下の `terser:` の版
- [ ] §2-4 の各コマンドの結果（jest の件数を含む）
- [ ] override を外したものがあれば、その名前と理由

---

## 4. 候補コミットでの `/security-check`（デプロイの前に止める条件）

§3 のレビューに合格した SHA を、作業ツリーで checkout して実行する。

```bash
cd /e/nagano_projects/shinmirai_backend01
git fetch origin
git switch --detach <SHA>
git status --short --untracked-files=no     # 何も出ないこと（追跡しているファイルに変更がない）
```

この状態で `/security-check` を実行し、**次をすべて満たすときだけ §5 に進む**。

| 対象 | 期待する結果 |
|---|---|
| `node`（stack.yml が申告する 22.23.5） | `state: ok`、P2 **0件**。§1-1 の11件の CVE が `results` に1件もない |
| `pnpm-lock.yaml` | `state: ok`、P2 **1件**。`results` にあるのは **CVE-2026-144291（glob 7.2.3）だけ** |
| 新しい検出 | P0・P1 が0件。CVE-2026-144291 以外の新しい CVE がない |

- 件数だけでなく、**CVE の ID の一覧で照合する**（2026-12-07 のスキャンの17件から、glob の1件を除いた16件が消えていること）。
- 満たさないときは、デプロイせずに差し戻す。新しい CVE が出たときは、その扱いを決めてから進める。
- `node` の行は stack.yml の**申告**を照合したもの。実際のイメージの Node の版は、§5 の `node -v` で確認する。
- 確認が済んだら、`git switch -` で元のブランチに戻る。

---

## 5. 本番デプロイ（担当者。ネットワーク隔離の無いモードで実施）

### 本番環境（大阪 ap-northeast-3 / アカウント 741448957802）

| リソース | 値 |
|---|---|
| ECS クラスタ / サービス | `sinmirai` / `sinmirai-api`・`sinmirai-web`（Fargate、コンテナ名 `Main`） |
| ECR | `741448957802.dkr.ecr.ap-northeast-3.amazonaws.com/sinmirai/api`・`.../sinmirai/web` |
| ALB のヘルスチェックのパス | api の TG は `/api/health`、web の TG は `/login` |
| 本番 URL | `https://fhwm.jp` |

> `docs/aws-setup-guide.md` は古い App Runner の構成のまま。**ECR に push しても自動ではデプロイされない**。`update-service --force-new-deployment` が必要。

### 5-1. 事前準備

1. Docker のデーモンが応答することと、空き容量を確認する。
   ```bash
   docker version
   df -h /c /e     # 足りなければ docker builder prune -af
   ```
2. AWS の認証と、ECR へのログイン。**以降はすべて同じ Bash で実行する**（変数・関数・`pipefail` を引き継ぐため）。
   ```bash
   set -o pipefail      # パイプラインの途中の失敗（docker build | tee など）を終了コードに反映させる
   REGION=ap-northeast-3
   CLUSTER=sinmirai
   ECR=741448957802.dkr.ecr.ap-northeast-3.amazonaws.com
   # Windows の aws.exe は --output text の行末に CR（\r）を付ける。比較が一致しなくなるので取り除く。
   # pipefail が有効なので、aws の終了コードはそのまま返る（2026-12-08 の実施で判明）
   aws() { command aws "$@" | tr -d '\r'; }
   aws sts get-caller-identity --query Account --output text   # 741448957802
   aws ecr get-login-password --region $REGION \
     | docker login --username AWS --password-stdin $ECR
   ```
3. 稼働中の**全タスク**のダイジェストを照合する関数を用意する（§5-2・§5-4・§5-5・§5-6 で使う）。
   `describe-tasks` は、取得できなかったタスク（`failures`）や、`Main` の digest がないタスクを出力に含めない。そのため「digest が1種類」だけでは、全タスクを確認できたことにならない。次の**すべて**を満たすときだけ `OK` を出し、終了コード 0 を返す。
   - `failures` が 0件
   - 稼働中のタスクの数 = サービスの `runningCount` = `desiredCount`
   - 取得できた digest の数 = 稼働中のタスクの数
   - digest が1種類（期待する digest を渡したときは、それと一致する）

   ```bash
   check_digests() {   # 使い方: check_digests <api|web> [期待するdigest]
     local S=$1 EXPECTED=$2 DESIRED RUNNING TASKS N_TASKS FAILURES DIGESTS N_DIGESTS KINDS
     read -r DESIRED RUNNING < <(aws ecs describe-services --region $REGION --cluster $CLUSTER \
       --services sinmirai-$S --query "services[0].[desiredCount,runningCount]" --output text)
     TASKS=$(aws ecs list-tasks --region $REGION --cluster $CLUSTER --service-name sinmirai-$S \
       --desired-status RUNNING --query "taskArns[]" --output text)
     N_TASKS=$(echo $TASKS | wc -w)
     if [ "$N_TASKS" -eq 0 ]; then echo "NG: 稼働中のタスクを取得できない"; return 1; fi
     FAILURES=$(aws ecs describe-tasks --region $REGION --cluster $CLUSTER --tasks $TASKS \
       --query "length(failures)" --output text)
     DIGESTS=$(aws ecs describe-tasks --region $REGION --cluster $CLUSTER --tasks $TASKS \
       --query "tasks[].containers[?name=='Main'].imageDigest[]" --output text | tr '\t' '\n' | grep -v '^$')
     N_DIGESTS=$(printf '%s\n' "$DIGESTS" | grep -c .)
     KINDS=$(printf '%s\n' "$DIGESTS" | grep . | sort -u)
     echo "desired=$DESIRED running=$RUNNING tasks=$N_TASKS failures=$FAILURES digests=$N_DIGESTS"
     printf '%s\n' "$DIGESTS" | grep . | sort | uniq -c
     if [ "$FAILURES" != 0 ] || [ "$N_TASKS" != "$RUNNING" ] || [ "$RUNNING" != "$DESIRED" ] \
        || [ "$N_DIGESTS" != "$N_TASKS" ] || [ "$(printf '%s\n' "$KINDS" | grep -c .)" != 1 ]; then
       echo "NG: 全タスクの digest を確認できない、または1種類でない"; return 1
     fi
     if [ -n "$EXPECTED" ] && [ "$KINDS" != "$EXPECTED" ]; then
       echo "NG: 期待する digest（$EXPECTED）と違う"; return 1
     fi
     echo "OK: $KINDS"
   }
   ```
   この関数は、aws コマンドを差し替えたモックで確認済み（正常／2台中1台しか digest が取れない／failures あり／2種類／期待と違う、の各ケース）。

4. ECR の `:latest` が指す digest を返す関数と、`:latest` を指定の digest に付け直す関数を用意する（§5-4・§5-5・§5-6 で使う）。
   ```bash
   latest_digest() {   # 使い方: latest_digest api
     aws ecr describe-images --region $REGION --repository-name sinmirai/$1 --image-ids imageTag=latest \
       --query "imageDetails[0].imageDigest" --output text
   }
   retag_latest() {    # 使い方: retag_latest api sha256:...   （:latest をその digest に付け直す）
     local S=$1 DIGEST=$2 MANIFEST MEDIA_TYPE
     MANIFEST=$(aws ecr batch-get-image --region $REGION --repository-name sinmirai/$S \
       --image-ids imageDigest=$DIGEST --query "images[0].imageManifest" --output text) || return 1
     MEDIA_TYPE=$(aws ecr batch-get-image --region $REGION --repository-name sinmirai/$S \
       --image-ids imageDigest=$DIGEST --query "images[0].imageManifestMediaType" --output text) || return 1
     # すでに :latest がその digest なら ImageAlreadyExistsException になるが、目的は達しているので問題ない
     aws ecr put-image --region $REGION --repository-name sinmirai/$S --image-tag latest \
       --image-manifest "$MANIFEST" --image-manifest-media-type "$MEDIA_TYPE"
     [ "$(latest_digest $S)" = "$DIGEST" ] && echo "OK: :latest = $DIGEST" || { echo "NG: :latest が $DIGEST ではない"; return 1; }
   }
   ```

5. ビルドしたイメージを `:latest` として push する関数を用意する（§5-4・§5-5 で使う）。**次をすべて満たしたときだけ** `PUSHED_DIGEST` を設定し、終了コード 0 を返す。`update-service` は、この関数が 0 を返したときだけ実行する。
   - `docker tag` が成功した
   - `docker push` が成功した（push の終了コードを直接見る。出力は取り込んだ後で表示する）
   - push の出力から digest を取れた
   - その digest が、稼働中の旧 digest（§5-2 の `ROLLBACK_DIGEST_<api|web>`）と違う
   - ECR の `:latest` が、その digest を指している
   ```bash
   push_latest() {   # 使い方: push_latest <api|web> <ROLLBACK_DIGEST>   成功したときだけ PUSHED_DIGEST を設定し 0 を返す
     local S=$1 OLD=$2 OUT RC DIGEST
     PUSHED_DIGEST=
     docker tag sinmirai/$S:$SHA $ECR/sinmirai/$S:latest || { echo "NG: docker tag に失敗"; return 1; }
     # tee /dev/stderr は Windows の Git Bash で失敗することがあるので使わない（正常な push まで失敗扱いになる）
     OUT=$(docker push $ECR/sinmirai/$S:latest 2>&1); RC=$?
     printf '%s\n' "$OUT" >&2
     [ $RC -eq 0 ] || { echo "NG: docker push に失敗（rc=$RC）"; return 1; }
     DIGEST=$(printf '%s\n' "$OUT" | sed -nE 's/.*digest: (sha256:[0-9a-f]{64}).*/\1/p' | tail -1)
     [ -n "$DIGEST" ] || { echo "NG: push の出力に digest がない"; return 1; }
     [ "$DIGEST" != "$OLD" ] || { echo "NG: push した digest が稼働中の旧 digest と同じ"; return 1; }
     [ "$(latest_digest $S)" = "$DIGEST" ] || { echo "NG: ECR の :latest が push した digest（$DIGEST）と違う"; return 1; }
     PUSHED_DIGEST=$DIGEST
     echo "OK: :latest = $PUSHED_DIGEST"
   }
   ```
   `check_digests`・`retag_latest`・`push_latest`・`deploy_verdict` は、aws と docker のコマンドをモックに差し替えて確認済み。`push_latest` は、正常／tag 失敗／push 失敗／`:latest` が古いまま／push した digest が旧と同じ、の各ケースで確かめ、正常のときだけ 0 を返した。

6. ECS のデプロイの状態を、**今回の deployment ID で絞って**表示・判定する関数を用意する（§5-4・§5-5・§5-6 で使う）。
   サービスの events には、前回までのデプロイのメッセージ（過去の rolling back など）も残っている。そのため、判定には events を使わず、**今回の deployment（`update-service` の応答から取った ID）の `status`・`rolloutState`** と、PRIMARY の deployment が今回のものかどうかを使う。events は、今回の ID を含むものだけを参考として表示する。
   ```bash
   deploy_status() {   # 使い方: deploy_status <api|web> <DEPLOY_ID>   表示だけ
     aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-$1 \
       --query "services[0].{primary:deployments[?status=='PRIMARY'] | [0].id, deployments:length(deployments), mine:deployments[?id=='$2'] | [0].{status:status,td:taskDefinition,state:rolloutState,reason:rolloutStateReason,desired:desiredCount,running:runningCount,failed:failedTasks}, events_of_mine:events[?contains(message, '$2')] | [0:8].[createdAt,message]}"
   }

   deploy_verdict() {   # 使い方: deploy_verdict <api|web> <DEPLOY_ID> <NEW_DIGEST> <PREV_DEPLOY_ID>
     # 戻り値: 0=成功 / 10=進行中 / 20=自動ロールバックした / 21=PRIMARY のまま FAILED / 30=判断できない（操作しない）
     local S=$1 ID=$2 NEW=$3 PREV=$4 OUT PRIMARY COUNT STATUS STATE
     if [ -z "$ID" ] || [ "$ID" = "None" ]; then
       echo "判定: 判断できない（今回の deployment ID がない）"; return 30
     fi
     OUT=$(aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-$S \
       --query "services[0].[deployments[?status=='PRIMARY'] | [0].id, length(deployments)]" --output text) \
       || { echo "判定: 判断できない（サービスの状態を取得できない）"; return 30; }
     read -r PRIMARY COUNT <<< "$OUT"
     OUT=$(aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-$S \
       --query "services[0].deployments[?id=='$ID'] | [0].[status, rolloutState]" --output text) \
       || { echo "判定: 判断できない（今回の deployment の状態を取得できない）"; return 30; }
     read -r STATUS STATE <<< "$OUT"
     echo "今回=$ID status=$STATUS state=$STATE / PRIMARY=$PRIMARY deployments=$COUNT / 前回=$PREV"
     if [ -z "$PRIMARY" ] || [ "$PRIMARY" = "None" ]; then
       echo "判定: 判断できない（PRIMARY の deployment が取れない）"; return 30
     fi
     if [ "$PRIMARY" = "$ID" ]; then
       case "$STATE" in
         IN_PROGRESS) echo "判定: 進行中"; return 10 ;;
         FAILED)      echo "判定: 今回の deployment が PRIMARY のまま FAILED（自動ロールバックしていない）"; return 21 ;;
         COMPLETED)
           if [ "$COUNT" = 1 ] && check_digests $S "$NEW" >/dev/null; then echo "判定: 成功"; return 0; fi ;;
       esac
       echo "判定: 判断できない（今回の deployment が PRIMARY だが、成功の条件を満たさない）"; return 30
     fi
     if [ -n "$PREV" ] && [ "$PRIMARY" = "$PREV" ]; then
       echo "判定: 自動ロールバックした（前回の deployment が PRIMARY に戻った）"; return 20
     fi
     echo "判定: 判断できない（PRIMARY が今回でも前回でもない。別のデプロイの可能性）"; return 30
   }
   ```
   - `describe-services` が失敗したとき、PRIMARY が取れないとき、PRIMARY が今回でも前回でもないとき（別の担当者が再デプロイした、など）は、**30 を返して操作を止める**。自動ロールバックとは扱わない。
   - 「自動ロールバックした」（20）と判定するのは、§5-2 で記録した**前回の deployment ID が PRIMARY に戻った**ときだけ。
   - 【推定】ECS の自動ロールバックは、前回の deployment を PRIMARY に戻す。もし ECS が新しい ID の deployment でロールバックした場合は、30（判断できない）になる。安全側（操作しない）に倒れるので、そのときは `deploy_status` を見て相談する。
   - events は判定に使わない。【推定】circuit breaker の events のメッセージには deployment ID が入る。入っていなくても判定には影響しない（events は表示だけに使う）。

   `deploy_verdict` は手順書から関数を取り出し、aws のコマンドをモックに差し替えて、次の各ケースで確かめた。
   - 進行中（前回の rolling back が events に残っていても「進行中」）→ 10
   - 成功 → 0
   - PRIMARY のまま FAILED → 21
   - 前回の deployment が PRIMARY に戻った → 20
   - 状態取得の失敗 → 30
   - PRIMARY が今回でも前回でもない → 30
   - COMPLETED だが digest が違う → 30
   - ID がない → 30

7. `update-service` の応答（deployment ID）が取れなかったときに、ECS が更新を受け付けていないことを確かめる関数を用意する（§5-4・§5-5 で使う。**読み取りだけ**で、何も書き換えない）。
   応答が途切れる前に ECS が更新を受け付けていることがある。そのため、ID が空というだけで「ECS は更新されていない」とは扱わない。
   また、ECS の deployment には、どのリクエストで作られたかを示す情報がない（作成時刻・リビジョン・残っている deployment は、別の担当者のデプロイでも同じになる）。そのため、**応答が取れなかったときは、観測した deployment を今回のものとして採用しない**。
   ```bash
   update_failure_check() {   # 使い方: update_failure_check <api|web> <PREV_DEPLOY_ID> <OLD_DIGEST>
     # 戻り値: 40=ECS は更新されていない（:latest を旧 digest に戻してよい）
     #         30=判別できない（今回の更新が受け付けられた可能性がある・別のデプロイがある・状態を取得できない。操作しない）
     local S=$1 PREV=$2 OLD=$3 OUT PRIMARY COUNT
     if [ -z "$PREV" ]; then
       echo "判定: 判別できない（前回の deployment ID がない）"; return 30
     fi
     OUT=$(aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-$S \
       --query "services[0].[deployments[?status=='PRIMARY'] | [0].id, length(deployments)]" \
       --output text) || { echo "判定: 判別できない（サービスの状態を取得できない）"; return 30; }
     read -r PRIMARY COUNT <<< "$OUT"
     echo "PRIMARY=$PRIMARY deployments=$COUNT / 前回=$PREV"
     if [ "$PRIMARY" = "$PREV" ] && [ "$COUNT" = 1 ] && check_digests $S "$OLD" >/dev/null; then
       echo "判定: ECS は更新されていない（前回の deployment だけで、全タスクが旧 digest）"; return 40
     fi
     echo "判定: 判別できない（今回の更新が受け付けられたか、別のデプロイがある可能性）"; return 30
   }
   ```
   - 40 は、**前回の deployment が PRIMARY で1件だけ、かつ稼働中の全タスクが旧 digest** のときだけ返す。このときだけ `:latest` を旧 digest に戻してよい。
   - それ以外はすべて 30。PRIMARY が前回でない deployment があっても、今回の更新で作られたとは扱わない（ID を採用して監視・復旧に進むと、別の担当者の変更を巻き戻すおそれがあるため）。**`:latest` も ECS も変えずに相談する**。
   - 30 のときに相談で使う材料: `deploy_status <api|web> ""`・`check_digests`・`latest_digest` の出力と、`update-service` を実行した時刻。今回の操作かどうかは、CloudTrail の `UpdateService` イベント（実行した IAM の主体・時刻）で人が確かめる。この手順書では、それを自動の判定には使わない。

8. 自動ロールバックの後に、前回の deployment に戻りきったかを確かめる関数を用意する（§5-6 で使う。**読み取りだけ**）。
   ```bash
   rollback_check() {   # 使い方: rollback_check <api|web> <PREV_DEPLOY_ID> <OLD_DIGEST> <TD>
     # 戻り値: 0=前回の deployment に戻りきった
     #         1=前回の deployment が PRIMARY だが、まだ戻りきっていない（COMPLETED でない・deployment が複数・digest が混ざる、など）
     #         30=前回の deployment が PRIMARY だと確認できない（操作しない）
     local S=$1 PREV=$2 OLD=$3 TD=$4 OUT PRIMARY PTD PSTATE COUNT
     if [ -z "$PREV" ]; then echo "判定: 確認できない（前回の deployment ID がない）"; return 30; fi
     OUT=$(aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-$S \
       --query "services[0].[deployments[?status=='PRIMARY'] | [0].id, deployments[?status=='PRIMARY'] | [0].taskDefinition, deployments[?status=='PRIMARY'] | [0].rolloutState, length(deployments)]" \
       --output text) || { echo "判定: 確認できない（サービスの状態を取得できない）"; return 30; }
     read -r PRIMARY PTD PSTATE COUNT <<< "$OUT"
     echo "PRIMARY=$PRIMARY td=$PTD state=$PSTATE deployments=$COUNT / 前回=$PREV"
     if [ "$PRIMARY" != "$PREV" ]; then
       echo "判定: 確認できない（PRIMARY が前回の deployment ではない）"; return 30
     fi
     if [ "$PSTATE" = COMPLETED ] && [ "$COUNT" = 1 ] && [ "$PTD" = "$TD" ] && check_digests $S "$OLD" >/dev/null; then
       echo "判定: 前回の deployment に戻りきった"; return 0
     fi
     echo "判定: 前回の deployment が PRIMARY だが、まだ戻りきっていない"; return 1
   }
   ```

9. ECR・ECS を書き換える直前に、PRIMARY の deployment が期待どおりかを確かめる関数を用意する（§5-6 の手動ロールバックで使う。**読み取りだけ**）。
   ```bash
   primary_is() {   # 使い方: primary_is <api|web> <EXPECTED_DEPLOY_ID>
     # 戻り値: 0=PRIMARY が期待した deployment / 30=違う・取得できない・期待する ID がない（書き換えない）
     local S=$1 EXP=$2 PRIMARY
     if [ -z "$EXP" ] || [ "$EXP" = "None" ]; then echo "NG: 期待する deployment ID がない"; return 30; fi
     PRIMARY=$(aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-$S        --query "services[0].deployments[?status=='PRIMARY'] | [0].id" --output text)        || { echo "NG: サービスの状態を取得できない"; return 30; }
     if [ "$PRIMARY" != "$EXP" ]; then echo "NG: PRIMARY（$PRIMARY）が期待した deployment（$EXP）と違う"; return 30; fi
     echo "OK: PRIMARY = $PRIMARY"
   }
   ```

   `update_failure_check`・`rollback_check`・`primary_is` も、手順書から取り出した関数を aws のコマンドをモックに差し替えて確かめた（ケースは §5-4・§5-6 の表を参照）。

### 5-2. ロールバック元の記録（稼働中のタスクから取る）

**ECR の `:latest` は使わない**。push と ECS の再デプロイは別の操作なので、`:latest` と稼働中のイメージが食い違っていることがある。リビジョンも決め打ちしない（2026-06-22 に `:5` を決め打ちして本番を巻き戻した事故がある）。

```bash
for S in api web; do
  echo "== $S"
  aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-$S \
    --query "services[0].{td:taskDefinition,desired:desiredCount,running:runningCount,deployments:length(deployments),primary:deployments[?status=='PRIMARY'] | [0].id}"
  check_digests $S
done
```

合格条件（1つでも外れたら着手しない）:
- 各サービスの `deployments` が **1**（デプロイの途中ではない）。
- 各サービスで `check_digests` が **`OK`**（failures が0件、digest の数 = 稼働中のタスクの数 = running = desired、digest が1種類）。
- そのダイジェストが ECR に残っている（`sha256:...` が返ること。エラーなら着手しない）。
  ```bash
  aws ecr describe-images --region $REGION --repository-name sinmirai/<api|web> \
    --image-ids imageDigest=<記録した値> --query "imageDetails[0].imageDigest" --output text
  ```

**記録するもの**: api と web それぞれの **リビジョン・タスク数・稼働中のダイジェスト・今の deployment ID（`primary`）**。後の手順で使うので、変数にも入れる（値は上の出力から写す）。deployment ID は、自動ロールバックで前回の deployment が PRIMARY に戻ったかの判定（`deploy_verdict`）に使う。
```bash
ROLLBACK_TD_api=<api の td> ; ROLLBACK_DIGEST_api=<api の digest> ; PREV_DEPLOY_ID_api=<api の primary>
ROLLBACK_TD_web=<web の td> ; ROLLBACK_DIGEST_web=<web の digest> ; PREV_DEPLOY_ID_web=<web の primary>
```

### 5-3. ビルド用のクリーンな作業ツリーを作る

Docker は、リポジトリのルートの `pnpm-lock.yaml`・`pnpm-workspace.yaml`・`package.json`・`tsconfig.base.json` も取り込む。そのため、普段の作業ツリーではなく、**§4 に合格した SHA だけを checkout した別の作業ツリー**でビルドする。

```bash
SHA=<§4 に合格したコミットの完全な SHA>
BUILD_DIR=/e/nagano_projects/shinmirai_build_${SHA:0:7}
cd /e/nagano_projects/shinmirai_backend01
git fetch origin
git worktree add --detach "$BUILD_DIR" "$SHA"
cd "$BUILD_DIR"
git rev-parse HEAD                                     # = $SHA
git status --short --ignored                           # 何も出ないこと（未追跡・無視されたファイルもない）
ls apps/web/public/.gitkeep                            # あること（無いと web のビルドが失敗する）
```

以降の `docker build` は、すべて `$BUILD_DIR` で実行する。

### 5-4. api のビルド・デプロイ

**ビルド**（`pipefail` が有効なことを先に確かめる。前回の残りを検証・push しないように、同じタグのローカルイメージは先に消す）
```bash
cd "$BUILD_DIR"
set -o | grep pipefail                                  # pipefail on であること
docker image rm sinmirai/api:$SHA 2>/dev/null           # 無ければエラーになるが問題ない
docker build --pull --progress=plain -t sinmirai/api:$SHA -f apps/api/Dockerfile . 2>&1 | tee "$TEMP/deploy-api.log"
BUILD_RC=$?
echo "build rc=$BUILD_RC"                               # 0 でなければここで中止（先に進まない）
grep -c "ERR_PNPM" "$TEMP/deploy-api.log"                # 0 であること
grep -E "using pnpm v" "$TEMP/deploy-api.log"           # "using pnpm v11.5.0" があるか
```

**pnpm の版の確認**: `pnpm install` の工程がキャッシュされる（ログに `CACHED` と出る）と、ビルドが成功しても `using pnpm v11.5.0` は今回のログに出ない。その場合は、builder ステージのイメージで pnpm の版を確かめる。
```bash
grep -A3 "RUN pnpm install --frozen-lockfile" "$TEMP/deploy-api.log" | grep CACHED   # 出れば、インストール工程はキャッシュ
docker build --target builder -t sinmirai/api-builder:$SHA -f apps/api/Dockerfile . > /dev/null \
  && docker run --rm sinmirai/api-builder:$SHA pnpm --version                         # 11.5.0
```

合格条件: **`build rc=0`**、`ERR_PNPM` が0行、そして次のどちらか。`build rc` が 0 でなければ、ログの検査の結果にかかわらず中止する。
- 今回のログに `using pnpm v11.5.0` がある
- インストール工程が `CACHED` で、builder ステージの `pnpm --version` が `11.5.0`

**ローカル検証**（push の前。どれかが期待と違えば**ここで中止**。本番には何も影響していない）
```bash
docker run --rm sinmirai/api:$SHA node -v                                  # v22.23.5（完全一致）
MSYS_NO_PATHCONV=1 docker run --rm --entrypoint sh sinmirai/api:$SHA \
  -c 'node -e "require(\"@sinmirai/shared\")" && echo shared-ok'           # shared-ok
```

**push とデプロイ**（`push_latest` が 0 を返したときだけ `update-service` を実行する）
```bash
NEW_DIGEST_api= ; DEPLOY_ID_api= ; PUSH_OK= ; UF_RC=
if push_latest api "$ROLLBACK_DIGEST_api"; then
  PUSH_OK=1
  NEW_DIGEST_api=$PUSHED_DIGEST
  date -u +%Y-%m-%dT%H:%M:%SZ                           # 実行時刻（応答が取れなかったときの相談の材料）
  # 応答から、今回作られた deployment（PRIMARY）の ID を取る。以降の判定はこの ID で行う
  DEPLOY_ID_api=$(aws ecs update-service --region $REGION --cluster $CLUSTER --service sinmirai-api \
    --task-definition "$ROLLBACK_TD_api" --force-new-deployment \
    --query "service.deployments[?status=='PRIMARY'] | [0].id" --output text)
  echo "update rc=$? deployment=$DEPLOY_ID_api"
  if [ -z "$DEPLOY_ID_api" ] || [ "$DEPLOY_ID_api" = "None" ]; then
    # 応答が取れなくても、ECS が更新を受け付けたことがある。ECS が更新されていないことを確かめる（読み取りだけ）
    DEPLOY_ID_api=
    sleep 15
    update_failure_check api "$PREV_DEPLOY_ID_api" "$ROLLBACK_DIGEST_api"; UF_RC=$?
    echo "update_failure_check=$UF_RC（観測した deployment は今回のものとして採用しない）"
  fi
  if [ -n "$DEPLOY_ID_api" ]; then
    aws ecs wait services-stable --region $REGION --cluster $CLUSTER --services sinmirai-api
    echo "wait rc=$?"
  fi
else
  echo "push_latest が NG。update-service は実行していない（本番は変わっていない）"
fi
```

**`push_latest` が NG のとき**（`PUSH_OK` が空）:
- ここで中止する。`update-service` は実行していないので、ECS は変わっていない。
- ただし、push が途中まで進んで `:latest` が動いていることがある。次のブロックで、`update-service` を実行していないこと（`PUSH_OK` が空）を条件に `:latest` を戻す（ECS が後でタスクを入れ替えたときに、検証していないイメージを使わないようにするため）。
  ```bash
  if [ -z "$PUSH_OK" ] && [ "$(latest_digest api)" != "$ROLLBACK_DIGEST_api" ]; then
    retag_latest api "$ROLLBACK_DIGEST_api"
  fi
  ```

**`update-service` の応答が取れなかったとき**（`deployment=` が空か `None`）: 上のブロックが `update_failure_check` で判別している。その結果で分ける。

| `update_failure_check` | 判断 | 次にやること |
|---|---|---|
| 40 | ECS は更新されていない（前回の deployment だけで、全タスクが旧 digest） | 下のブロックで `:latest` を旧 digest に戻し、中止する |
| 30 | 判別できない（今回の更新が受け付けられたか、別のデプロイがある可能性） | **操作しない**（`:latest` も ECS も変えない。待機・判定・手動復旧にも進まない）。`deploy_status api ""`・`check_digests api`・`latest_digest api` の結果と、`update-service` を実行した時刻を添えて相談する。今回の操作かどうかは CloudTrail の `UpdateService` イベントで人が確かめる |

```bash
# update_failure_check=40 のときだけ :latest を戻す（それ以外は何もしない）
if [ "$UF_RC" = 40 ]; then
  retag_latest api "$ROLLBACK_DIGEST_api"
else
  echo "update_failure_check=$UF_RC: :latest は書き換えない"
fi
```

#### 待機の結果の判定（今回の deployment ID で判定する）

`wait rc=0` でも 0 でなくても、**必ず `deploy_verdict` で判定してから**次へ進む。サービスの events には前回までのデプロイのメッセージ（過去の rolling back など）が残っているので、events の一覧だけで判断しない。

```bash
deploy_verdict api "$DEPLOY_ID_api" "$NEW_DIGEST_api" "$PREV_DEPLOY_ID_api"; echo "verdict=$?"
deploy_status api "$DEPLOY_ID_api"      # 参考表示（今回の deployment と、今回の ID を含む events だけ）
```

| `verdict` | 判断 | 次にやること |
|---|---|---|
| 0 | **成功**（今回の deployment が PRIMARY・COMPLETED・1件だけで、全タスクが新しい digest） | 下の受け入れ確認へ進む |
| 10 | **進行中**（今回の deployment が PRIMARY で IN_PROGRESS） | `aws ecs wait services-stable ...` をもう一度実行し、`deploy_verdict` で判定し直す。初回の `update-service` から**30分**を過ぎても終わらなければ、それ以上は操作せずに `deploy_status` の結果を添えて相談する |
| 20 | **自動ロールバックした**（§5-2 で記録した前回の deployment が PRIMARY に戻った） | §5-6 の「自動ロールバックが起きたとき」へ進む |
| 21 | **今回の deployment が PRIMARY のまま FAILED**（自動ロールバックが動いていない） | 判定には戻らない。§5-6 の「手で戻すとき」へ進む |
| 30 | **判断できない**（状態を取得できない、PRIMARY が今回でも前回でもない＝別のデプロイの可能性、COMPLETED なのに digest が合わない、ID がない、など） | **操作しない**（`:latest` の付け直しも ECS の更新もしない）。`deploy_status` と `check_digests api` の結果を添えて相談する |

**受け入れ確認**
```bash
# ① 今回の deployment が成功している（verdict=0。PRIMARY・COMPLETED・1件だけ・全タスクが NEW_DIGEST_api）
deploy_verdict api "$DEPLOY_ID_api" "$NEW_DIGEST_api" "$PREV_DEPLOY_ID_api"; echo "verdict=$?"

# ② リビジョンが記録した値のまま、今回の deployment で失敗したタスクがない
aws ecs describe-services --region $REGION --cluster $CLUSTER --services sinmirai-api \
  --query "services[0].deployments[?id=='$DEPLOY_ID_api'] | [0].{td:taskDefinition,failed:failedTasks}"
#   → td = ROLLBACK_TD_api、failed = 0

# ③ 稼働中の全タスクが NEW_DIGEST_api（OK が出ること）
check_digests api "$NEW_DIGEST_api"

# ④ ヘルスチェック
curl -s -o /dev/null -w "%{http_code}\n" https://fhwm.jp/api/health    # 200

# ⑤ 今回の ID を含む events に、失敗やロールバックのメッセージがない（過去のデプロイの events は見ない）
deploy_status api "$DEPLOY_ID_api"
```

**記録**: `SHA` と `NEW_DIGEST_api` の組。

`/api/health` は DB しか見ていない。そのため、200 でも S3 や CloudFront の署名の不具合は検知できない。§5-7 の機能確認まで行う。

### 5-5. web のビルド・デプロイ

**ビルド**（`NEXT_PUBLIC_API_URL` はビルド時に埋め込まれる。値を間違えると、管理画面が API に繋がらなくなる）
```bash
cd "$BUILD_DIR"
set -o | grep pipefail                                  # pipefail on であること
docker image rm sinmirai/web:$SHA 2>/dev/null           # 前回の残りを消す。無ければエラーになるが問題ない
docker build --pull --progress=plain -t sinmirai/web:$SHA -f apps/web/Dockerfile \
  --build-arg NEXT_PUBLIC_API_URL=https://fhwm.jp/api . 2>&1 | tee "$TEMP/deploy-web.log"
BUILD_RC=$?
echo "build rc=$BUILD_RC"                               # 0 でなければここで中止（先に進まない）
grep -c "ERR_PNPM" "$TEMP/deploy-web.log"                # 0 であること
grep -E "using pnpm v" "$TEMP/deploy-web.log"           # "using pnpm v11.5.0" があるか
```
ログに `using pnpm v11.5.0` が無いときは、§5-4 と同じく builder ステージで版を確かめる。
```bash
grep -A3 "RUN pnpm install --frozen-lockfile" "$TEMP/deploy-web.log" | grep CACHED
docker build --target builder -t sinmirai/web-builder:$SHA -f apps/web/Dockerfile \
  --build-arg NEXT_PUBLIC_API_URL=https://fhwm.jp/api . > /dev/null \
  && docker run --rm sinmirai/web-builder:$SHA pnpm --version                         # 11.5.0
```
合格条件は §5-4 と同じ（**`build rc=0`**、`ERR_PNPM` が0行、pnpm 11.5.0 をログか builder ステージで確認）。

**ローカル検証**（どれかが期待と違えば**ここで中止**。api は新しいまま動いていてよい）
```bash
docker run --rm sinmirai/web:$SHA node -v                  # v22.23.5（完全一致）
docker run -d --name web-predeploy -p 3999:3000 sinmirai/web:$SHA
# 数秒待ってから
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3999/login     # 200
docker rm -f web-predeploy
```

**push とデプロイ**（`push_latest` が 0 を返したときだけ `update-service` を実行する）
```bash
NEW_DIGEST_web= ; DEPLOY_ID_web= ; PUSH_OK= ; UF_RC=
if push_latest web "$ROLLBACK_DIGEST_web"; then
  PUSH_OK=1
  NEW_DIGEST_web=$PUSHED_DIGEST
  date -u +%Y-%m-%dT%H:%M:%SZ                           # 実行時刻（応答が取れなかったときの相談の材料）
  DEPLOY_ID_web=$(aws ecs update-service --region $REGION --cluster $CLUSTER --service sinmirai-web \
    --task-definition "$ROLLBACK_TD_web" --force-new-deployment \
    --query "service.deployments[?status=='PRIMARY'] | [0].id" --output text)
  echo "update rc=$? deployment=$DEPLOY_ID_web"
  if [ -z "$DEPLOY_ID_web" ] || [ "$DEPLOY_ID_web" = "None" ]; then
    DEPLOY_ID_web=
    sleep 15
    update_failure_check web "$PREV_DEPLOY_ID_web" "$ROLLBACK_DIGEST_web"; UF_RC=$?
    echo "update_failure_check=$UF_RC（観測した deployment は今回のものとして採用しない）"
  fi
  if [ -n "$DEPLOY_ID_web" ]; then
    aws ecs wait services-stable --region $REGION --cluster $CLUSTER --services sinmirai-web
    echo "wait rc=$?"
  fi
else
  echo "push_latest が NG。update-service は実行していない（本番は変わっていない）"
fi
```

失敗したときの扱いは §5-4 と同じ（`:latest` だけの差では戻さない）。
- **`push_latest` が NG のとき**（`PUSH_OK` が空）: 中止する。次のブロックで `:latest` を戻す。
  ```bash
  if [ -z "$PUSH_OK" ] && [ "$(latest_digest web)" != "$ROLLBACK_DIGEST_web" ]; then
    retag_latest web "$ROLLBACK_DIGEST_web"
  fi
  ```
- **`update-service` の応答が取れなかったとき**: §5-4 の `update_failure_check` の表で分ける。40 なら次のブロックで `:latest` を戻して中止、30 なら**操作しない**で相談する（観測した deployment を今回のものとして採用しない）。
  ```bash
  if [ "$UF_RC" = 40 ]; then
    retag_latest web "$ROLLBACK_DIGEST_web"
  else
    echo "update_failure_check=$UF_RC: :latest は書き換えない"
  fi
  ```

`wait rc` の値にかかわらず、§5-4 の「待機の結果の判定」を `web` で行う（`deploy_verdict web "$DEPLOY_ID_web" "$NEW_DIGEST_web" "$PREV_DEPLOY_ID_web"`）。**タイムアウトしただけではロールバックしない**。

**受け入れ確認**: §5-4 の①②③⑤を `web`（`DEPLOY_ID_web`・`ROLLBACK_TD_web`・`NEW_DIGEST_web`）に読み替えて行う。加えて次を確認する。
```bash
curl -s -o /dev/null -w "%{http_code}\n" https://fhwm.jp/login   # 200
curl -s -o /dev/null -w "%{http_code}\n" https://fhwm.jp/        # 307（未ログインなら /login へ。仕様どおり）
```

**記録**: `SHA` と `NEW_DIGEST_web` の組。

### 5-6. ロールバック

| 症状 | 戻す対象 |
|---|---|
| api が起動しない、`/api/health` が 200 でない、ログインやアップロードの不具合 | api だけ |
| 画面が出ない、`/login` が 200 でない | web だけ |
| どちらが原因か判断できない | api と web の両方 |

> ⚠️ **`:latest` が失敗したイメージを指している間は、`--force-new-deployment` を実行しない**。ECS はデプロイのたびに `:latest` を digest に解決し直すので、失敗したイメージがもう一度投入される。どの経路で戻すときも、**先に `:latest` を旧 digest に付け直す**。

以下ではまず、対象のサービスと、§5-2 で記録した値を設定する。
```bash
S=api                                   # web のときは、下の _api をすべて _web にする
ROLLBACK_DIGEST=$ROLLBACK_DIGEST_api
ROLLBACK_TD=$ROLLBACK_TD_api
DEPLOY_ID=$DEPLOY_ID_api                # §5-4 で作った、今回の（失敗した）deployment
NEW_DIGEST=$NEW_DIGEST_api
PREV_DEPLOY_ID=$PREV_DEPLOY_ID_api      # §5-2 で記録した、前回の deployment
RB_WAIT_STARTED=                        # 自動ロールバックの確認を始めた時刻（下の①②で最初の1回だけ入る）
RB_STUCK=                               # ③' で「30分を過ぎても戻りきらない」と判定したときだけ 1 になる
```

#### 自動ロールバックが起きたとき（§5-4 の「待機の結果の判定」が 20 のとき）

ECS の自動ロールバックは、直前に成功したデプロイ（そのとき解決した旧 digest）に戻す。ただし **ECR の `:latest` は失敗したイメージを指したまま**なので、次の順で片付ける。

**①② 確認（読み取りだけ。何も書き換えない）**
```bash
: "${RB_WAIT_STARTED:=$(date +%s)}"       # 最初の1回だけ記録する（やり直しでは変わらない）
RB_CHECK=
# ① 自動ロールバックが終わるのを待つ（タイムアウトしても、そのまま②の判定に進んでよい）
aws ecs wait services-stable --region $REGION --cluster $CLUSTER --services sinmirai-$S
echo "wait rc=$?"
# ② 前回の deployment に戻りきったかを判定する
rollback_check $S "$PREV_DEPLOY_ID" "$ROLLBACK_DIGEST" "$ROLLBACK_TD"; RB_CHECK=$?
echo "rollback_check=$RB_CHECK"
deploy_status $S "$DEPLOY_ID"           # 参考: 今回の deployment がどうなったか（一覧から消えていれば mine は null）
check_digests $S "$ROLLBACK_DIGEST"     # 参考: 稼働中のタスクの digest
echo "確認を始めてから $(( ($(date +%s) - RB_WAIT_STARTED) / 60 )) 分"
```

| `rollback_check` | 判断 | 次にやること |
|---|---|---|
| 0 | 前回の deployment に戻りきった（PRIMARY = `PREV_DEPLOY_ID`・COMPLETED・1件だけ・リビジョンが `ROLLBACK_TD`・全タスクが旧 digest） | 下の「③④ 片付け」へ進む |
| 1 | 前回の deployment が PRIMARY だが、まだ戻りきっていない | **書き換えない**。①②をやり直す（監視を続ける）。確認を始めてから**30分**を過ぎても 1 のままなら（新旧の digest が混ざったまま、など）、下の「③' 30分を過ぎても戻りきらないとき」へ進む |
| 30 | 前回の deployment が PRIMARY だと確認できない（状態を取得できない、今回か別の deployment が PRIMARY、など） | **判定に戻らず、操作しない**（③も実行しない）。`deploy_status` と `check_digests` の結果を添えて相談する（別の担当者のデプロイを巻き戻さないため） |

**③④ 片付け（`rollback_check` が 0 のときだけ `:latest` を書き換える）**
```bash
# ③ :latest を旧 digest に付け直す（前回の deployment に戻りきったときだけ）
if [ "$RB_CHECK" = 0 ]; then
  retag_latest $S "$ROLLBACK_DIGEST"
else
  echo "rollback_check=${RB_CHECK:-未実行}: 戻りきっていないので、:latest は書き換えない"
fi

# ④ ヘルスチェック（api は /api/health、web は /login が 200）
curl -s -o /dev/null -w "%{http_code}\n" https://fhwm.jp/api/health
curl -s -o /dev/null -w "%{http_code}\n" https://fhwm.jp/login
```

- ③は、`rollback_check` が 0 でも**必ず行う**（後の再デプロイや ECS によるタスクの入れ替えで、失敗したイメージが使われないようにするため）。
- `RB_CHECK` は①②のブロックの先頭で空にしている。①②を実行せずに③を実行しても、`:latest` は書き換わらない。

**③' 30分を過ぎても戻りきらないとき（`rollback_check` が 1 のままのときだけ。読み取りだけで、ここでは何も書き換えない）**
```bash
RB_ELAPSED=$(( $(date +%s) - ${RB_WAIT_STARTED:-$(date +%s)} ))
if [ "$RB_CHECK" = 1 ] && [ -n "$RB_WAIT_STARTED" ] && [ "$RB_ELAPSED" -ge 1800 ]; then
  RB_STUCK=1
  echo "rollback_check=1 のまま $((RB_ELAPSED / 60)) 分: 下の『手で戻すとき』へ進む"
else
  echo "rollback_check=${RB_CHECK:-未実行} / 経過 $((RB_ELAPSED / 60)) 分: 手で戻す条件を満たさない（1 なら①②をやり直す。30 なら操作せずに相談する）"
fi
```
- 「手で戻すとき」へ進むのは、この表示が「手で戻すとき」へ進む、になったときだけ。そこで `:latest` を付け直し、`update-service` で旧 digest に戻す（PRIMARY が前回の deployment だと確認できているので、別の担当者の変更を巻き戻すことはない）。
- 30分の起点は `RB_WAIT_STARTED`（①②を最初に実行した時刻）。①②をやり直しても変わらない。

#### 手で戻すとき（受け入れ確認や機能確認で不具合が見つかったとき、判定が 21＝今回の deployment が PRIMARY のまま FAILED のとき、または③' で30分を過ぎても戻りきらないとき）

判定が 21 のときは、自動ロールバックが動いていない（サーキットブレーカーのロールバックが無効、など）。待っても PRIMARY は前回に戻らないので、判定を繰り返さずにここで戻す。

以前の判定や機能確認から実行までの間に、別の担当者がデプロイしていることがある。そのため、**書き換えの直前に PRIMARY を取り直し**、期待した deployment のときだけ進める。
- 通常（受け入れ確認・機能確認で不具合が見つかった、判定が 21）: PRIMARY が**今回の `DEPLOY_ID`** であること
- ③' で30分を過ぎても戻りきらないとき（`RB_STUCK=1`）: PRIMARY が**前回の `PREV_DEPLOY_ID`** であること

`primary_is` が OK のときだけ `retag_latest` を実行し、`retag_latest` が 0 を返し、もう一度 `primary_is` が OK のときだけ `update-service` を実行する。
```bash
RB_DEPLOY_ID= ; RB_EXPECT=
if [ "$RB_STUCK" = 1 ]; then RB_EXPECT=$PREV_DEPLOY_ID; else RB_EXPECT=$DEPLOY_ID; fi
echo "期待する PRIMARY: $RB_EXPECT"
if ! primary_is $S "$RB_EXPECT"; then
  echo "PRIMARY が期待と違う・取得できない。:latest も ECS も変更しない"
elif ! retag_latest $S "$ROLLBACK_DIGEST"; then
  echo "retag_latest が NG。update-service は実行していない（実行すると :latest の失敗イメージが再投入される）"
elif ! primary_is $S "$RB_EXPECT"; then
  echo "付け直しの間に PRIMARY が変わった。:latest は旧 digest に付け直し済み。update-service は実行していない"
else
  RB_DEPLOY_ID=$(aws ecs update-service --region $REGION --cluster $CLUSTER --service sinmirai-$S \
    --task-definition "$ROLLBACK_TD" --force-new-deployment \
    --query "service.deployments[?status=='PRIMARY'] | [0].id" --output text)
  echo "update rc=$? deployment=$RB_DEPLOY_ID"
  if [ -n "$RB_DEPLOY_ID" ] && [ "$RB_DEPLOY_ID" != "None" ]; then
    aws ecs wait services-stable --region $REGION --cluster $CLUSTER --services sinmirai-$S
    echo "wait rc=$?"
  fi
fi
# 戻すデプロイの判定（ここでの「新しい digest」は ROLLBACK_DIGEST。前回の ID は渡さない）
deploy_verdict $S "$RB_DEPLOY_ID" "$ROLLBACK_DIGEST" ""; echo "verdict=$?"
```
- 1回目の `primary_is` が NG のときは、`:latest` も ECS も変更していない。別の担当者のデプロイがある可能性があるので、それ以上操作せず、`deploy_status $S ""` と `check_digests $S` の結果を添えて相談する。
- `retag_latest` が NG のとき、2回目の `primary_is` が NG のとき（`:latest` は旧 digest に付け直してある。そのことも伝える）、または `update-service` が失敗したとき（`deployment=` が空か `None`）は、それ以上操作しない。`latest_digest $S` と `deploy_status $S ""` の結果を添えて相談する。
- `verdict` は 0 なら戻せた、10 なら進行中なので待ち直して判定し直す。**21（戻すデプロイも FAILED）と 30 は、それ以上操作せずに相談する**（手で戻す操作を繰り返さない）。

#### 戻した後の確認（どちらの経路でも。合格するまで「戻した」と報告しない）
- `latest_digest $S` が `ROLLBACK_DIGEST` を返す。
- `check_digests $S "$ROLLBACK_DIGEST"` が **`OK`**（failures が0件、digest の数 = 稼働中のタスクの数 = running = desired、すべて旧 digest）。
- `deployments` が1件、`state` が COMPLETED、`td` が `ROLLBACK_TD`。
- ヘルスチェック: api は `/api/health`、web は `/login` が 200。

ロールバックすると、脆弱な Node と依存に戻る。原因を潰して、早めに再実施する。**ロールバックした場合、PR はマージしない**（§5-9 に進まない）。

### 5-7. 機能確認（人手。ログインはユーザー本人が行う）

ブラウザで `https://fhwm.jp` にログインして、次を確認する。
- [ ] ダッシュボードと筐体一覧が表示される（api と web が疎通している）
- [ ] コンテンツ詳細で、動画とサムネイルが再生・表示される（CloudFront の署名 URL と、S3 への外向き HTTPS）
- [ ] 筐体詳細の最終通信時刻が更新されている（筐体からの heartbeat が届いている）

### 5-8. 後片付け

```bash
cd /e/nagano_projects/shinmirai_backend01
git worktree remove "$BUILD_DIR"
```

### 5-9. PR のマージと、マージ後の main の確認

§4 で検査し、§5 でデプロイしたのは候補の `SHA`。その後に main が進むと、マージした結果の依存や `.security/stack.yml` が、本番に出したものとずれることがある。そのため、マージの前と後で、**ビルドとスキャンの入力**が `SHA` と同じであることを確かめる。

ビルドとスキャンの入力は、`apps/`・`packages/`・`.security/`・`pnpm-lock.yaml`・`pnpm-workspace.yaml`・`package.json`・`tsconfig.base.json`・`.dockerignore` とする（Dockerfile が取り込むものと、`/security-check` が読むもの）。両方のイメージはリポジトリのルートをビルドコンテキストにする。そのため、`.dockerignore` が変わると、`apps/` や `packages/` が同じでも Docker に渡るファイルが変わる。

**マージの直前**（PR の番号を `PR=<番号>` に入れる）
```bash
cd /e/nagano_projects/shinmirai_backend01
git fetch origin
INPUTS="apps packages .security pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json .dockerignore"

# ① PR の head がデプロイした SHA と同じ（PR に追加のコミットがない）
[ "$(gh pr view $PR --json headRefOid -q .headRefOid)" = "$SHA" ] && echo "OK: head = SHA" || echo "NG: head が違う"

# ② 今の main とマージした結果の、ビルドとスキャンの入力が SHA と同じ
MERGED_TREE=$(git merge-tree --write-tree origin/main "$SHA") || echo "NG: 衝突がある"
git diff --stat "$SHA" "$MERGED_TREE" -- $INPUTS        # 何も出ないこと
```

- ①か②が合格しないときはマージしない。main に入った変更を取り込んで（rebase など）新しい SHA を作り、§3 のレビュー・§4 の検査・§5 のデプロイをやり直す。
- 合格したら PR をマージする（マージはユーザーが行う）。

**マージの後**
```bash
git switch main
git pull --ff-only origin main
git log -1 --format=%H                                  # マージ後の main の SHA を MAIN_SHA として記録
git diff --stat "$SHA" HEAD -- $INPUTS                  # 何も出ないこと
```

この状態で `/security-check` を実行し、**結果を記録する**。期待する結果は §4 と同じ（`node` は P2 0件、`pnpm-lock.yaml` は P2 1件で CVE-2026-144291 だけ）。違ったら、その差を報告する。

---

## 6. 完了条件（観測できる値）

- [ ] §4: 候補の SHA での `/security-check` が、`node` は P2 0件、`pnpm-lock.yaml` は P2 1件（CVE-2026-144291 だけ）
- [ ] §5-2: api と web それぞれのリビジョン・タスク数・稼働中のダイジェスト・前回の deployment ID（`PREV_DEPLOY_ID_<api|web>`）を記録した。`check_digests` が OK（全タスクを取得でき、1種類）で、ECR に残っていることを確認した
- [ ] §5-3: ビルドに使った作業ツリーの `HEAD` が SHA と一致し、クリーンだった
- [ ] api: `build rc=0` / pnpm 11.5.0 / `node -v` が v22.23.5 / `push_latest` が OK（`:latest` = NEW_DIGEST_api）/ COMPLETED / `check_digests api` が NEW_DIGEST_api で OK / `/api/health` 200
- [ ] web: `build rc=0` / pnpm 11.5.0 / `node -v` が v22.23.5 / `push_latest` が OK（`:latest` = NEW_DIGEST_web）/ COMPLETED / `check_digests web` が NEW_DIGEST_web で OK / `/login` 200 / `/` 307
- [ ] api・web それぞれの今回の deployment ID（`DEPLOY_ID_api`・`DEPLOY_ID_web`）と、`deploy_verdict` の結果（verdict=0）を記録した。待機がタイムアウトした場合は、途中の判定とその根拠（`deploy_status`・`check_digests` の出力）も記録した
- [ ] タスク定義のリビジョンが、§5-2 で記録した値から変わっていない
- [ ] （`update-service` の応答が取れなかった場合）`update_failure_check` の結果（40 / 30）と、`:latest` を書き換えたかどうかを記録した。`:latest` を戻したのは 40 のときだけで、観測した deployment を今回のものとして採用していない
- [ ] §5-7 の機能確認（ユーザー）
- [ ] **SHA と NEW_DIGEST_api・NEW_DIGEST_web の組**と実施日を、プロジェクトメモに記録した
- [ ] §5-9: マージの直前に、PR の head = SHA で、マージした結果の入力が SHA と同じだった
- [ ] §5-9: マージ後の main（MAIN_SHA）の入力が SHA と同じで、`/security-check` の結果を記録した（期待は §4 と同じ）
- [ ] （ロールバックした場合）`:latest` と全稼働タスクが旧 digest で、PR はマージしていない。自動ロールバックで `:latest` を付け直したのは、`rollback_check` が 0 のとき、または 1 のまま30分を過ぎて「手で戻すとき」に進んだときだけ。手で戻したときは、書き換えの直前の `primary_is` が OK だった（通常は `DEPLOY_ID`、③' からは `PREV_DEPLOY_ID`）

**残ってよいもの**: glob@7.2.3 の CVE-2026-144291（P2。リスク受容。§1-3）

---

## 7. 撤回した案（同じ案に戻らないため）

- ロールバック元に ECR の `:latest` を退避する案 → 稼働中のイメージと食い違うことがあり、障害時に別の版を起動するおそれがあるので不採用
- `git status --short -- apps packages` でビルド入力を確認する案 → ルートの lockfile や設定の変更を検出できないので不採用。SHA を checkout したクリーンな worktree でビルドする方式に変えた
- `/security-check` での確認をデプロイとマージの後にだけ行う案 → 修正が欠けた候補を本番に出してしまうので不採用。§4 で止める条件にした
- 自動ロールバックの後は、記録して報告するだけで終える案 → `:latest` に失敗したイメージが残り、次の再デプロイで再投入されるので不採用。§5-6 で `:latest` も旧 digest に戻す
- 「digest が1種類」だけで全タスクを確認したとみなす案 → `describe-tasks` は取得できなかったタスクを出力に含めないので不採用。`check_digests` で件数と failures も照合する
- `docker push ... || echo` で失敗を表示するだけの案 → 表示した後も次の行に進み、ECS の更新まで到達するので不採用。`push_latest` の終了コードを `update-service` の実行条件にした
- `services-stable` がタイムアウトしたらロールバックに進む案 → デプロイがまだ進行中のことがあり、成功するデプロイを戻してしまうので不採用。§5-4 の「待機の結果の判定」で状態を見てから分ける
- サービスの直近の events（rolling back など）で失敗を判定する案 → 前回までのデプロイの events も残っているので不採用。今回の deployment ID の `rolloutState` と、PRIMARY が今回のものかで判定する（`deploy_verdict`）
- 「今回の deployment が PRIMARY でなくなった」ことを自動ロールバックとみなす案 → 状態の取得失敗や別の担当者のデプロイでも成り立ち、旧 digest への付け替えに進んでしまうので不採用。§5-2 で記録した**前回の deployment ID が PRIMARY に戻ったとき**だけ自動ロールバックとし、それ以外は 30（操作しない）にした
- PRIMARY のまま FAILED を自動ロールバックの手順に送る案 → 自動ロールバックの手順が判定に戻し、往復するので不採用。21 として「手で戻すとき」へ直接進める
- `docker push ... | tee /dev/stderr` で出力を表示する案 → Windows の Git Bash で `/dev/stderr` が使えず、正常な push まで失敗扱いになるので不採用
- 応答が取れなかったとき、作成時刻・リビジョン・前回が ACTIVE で残ることから、PRIMARY の deployment を今回の更新とみなして監視を続ける案 → 直前に別の担当者が同じリビジョンで作ったデプロイも同じ条件を満たし、その ID を採用して手動復旧で別担当者の変更を巻き戻しうるので不採用。deployment にはリクエストとのひも付けがないので、応答が取れなかったときは採用せず 30（操作しない）にした
- 自動ロールバックの片付けで、`rollback_check` が 1（前回が PRIMARY だが戻りきっていない）でも `:latest` を付け直す案 → 表では監視を続ける段階なのに、初回の 1 で書き換えてしまうので不採用。通常の片付けは 0 のときだけにし、1 のまま30分を過ぎたときは③' の別の分岐から「手で戻すとき」へ進む
- 手動ロールバックを、以前の判定や機能確認の結果だけを根拠に実行する案 → 確認から実行までに別の担当者がデプロイすると、その変更を上書きしうるので不採用。書き換えの直前（`retag_latest` の前と `update-service` の前）に `primary_is` で PRIMARY を取り直し、通常は今回の `DEPLOY_ID`、③' からは `PREV_DEPLOY_ID` と一致するときだけ進める
- 自動ロールバックの確認と `:latest` の付け直しを1つのコードブロックに書く案 → まとめて実行すると、PRIMARY が別の ID で `check_digests` が失敗しても `retag_latest` に到達するので不採用。読み取り（`rollback_check`）と書き換えを別ブロックにし、通常の片付けでは `rollback_check` が 0 のときだけ書き換える（1 のまま30分を過ぎたときは③' から「手で戻すとき」へ進む）
- `update-service` の応答（deployment ID）が取れなければ `:latest` を旧版に戻す案 → 応答が途切れる前に ECS が更新を受け付けていることがあり、`:latest` の差だけでは判断できないので不採用。`update_failure_check` で、前回の deployment だけが残り全タスクが旧 digest（40）のときだけ戻し、それ以外（30）は操作しない
- pnpm の版を今回のビルドログだけで確認する案 → インストール工程がキャッシュされるとログに出ないので不採用。その場合は builder ステージで `pnpm --version` を見る

## 8. スコープ外（やらないこと）

- jest 29 → 30 の更新（glob 7 を消す手段の候補。ts-jest や設定への波及を調べる別タスク）
- eslint 9 と 10 の混在の整理、`minimatch@3.1.5` の扱い
- api のイメージから devDependencies を抜く改修（runner で `pnpm deploy --prod` などを使う）。攻撃面は減るが、prisma CLI を実行時に使っているので影響の調査が要る。別タスク
- ECR のイメージに SHA のタグを付ける運用の追加
- 開発者のローカル（fnm）の Node を 22.23.5 に上げること（任意。本番のランタイムとは関係ない）
- 上記以外の依存の版の更新、`package.json` の変更
