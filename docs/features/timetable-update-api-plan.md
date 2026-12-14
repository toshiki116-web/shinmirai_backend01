# タイムテーブル更新API（HustechWebAPI）実装指示書

作成日: 2026-07-30
対象リポジトリ: **HustechWebAPI（現地PC側・本リポジトリではない）**
ソース所在: `C:\naganoprojects_science\science_data\01-web-application\03-source\HustechWebAPI\HustechWebAPI\`
実装担当: CodeX ／ プラン・レビュー: Claude

---

## 0. 背景と目的

投影アプリの設定パネルに「注水／排水時間の変更」機能を追加する。
変更値の保存先は HustechWebAPI（シンOperationAPI）の `appsettings.json` 内
`OperationProgression` の `durationSeconds` だが、**投影アプリから直接 JSON を
編集する案は不採用**（PCごとに配置パスが異なり、パス解決をアプリ側に持たせられないため）。

そこで HustechWebAPI に「タイムテーブル更新API」を新設し、
**パス解決をAPIサーバー側（自分自身の設定ファイル）に閉じ込める**。

```
投影アプリ設定パネル ──(id, durationSeconds)──▶ タイムテーブル更新API
                                                      │
                                                      ▼
                                    appsettings.json の OperationProgression
                                    該当 id の durationSeconds のみ書換え
                                                      │
                                                      ▼
                                    自動進行機能が次回読込時に新値を使用
```

### 事実・推定の区別（重要）
- 【確認済】プラン作成PC（E:）には HustechWebAPI のソースが存在しない。
  旧デプロイ版（`Shinmirai_apps\シン人間洗濯機\centralPC\Hustech\www\appsettings.json`）には
  **`OperationProgression` 節がまだ無い**＝現地ソースの方が新しい。
- 【推定】`OperationProgression` は進行ID（id）ごとに `durationSeconds` を持つ配列 or オブジェクト。
- 【方針】本指示書の §1（実装前の必須確認）で実コードの形状を確認してから着手する。
  **形状が推定と異なる場合は実装を止めて形状を報告すること**（推定のまま固定実装しない）。

---

## 1. 実装前の必須確認（この結果を最初に報告する）

実装に入る前に、現地ソースで以下を grep / Read して確認する。

1. **`OperationProgression` の実際の JSON 形状**
   （配列か辞書か、キー名は `id`/`durationSeconds` か、注水・排水以外にどんな行程があるか）
2. **`OperationProgression` の消費者一覧**（`grep -r "OperationProgression"`）
   - 読む側を全列挙する: 自動進行機能／ID更新機能／ID返却機能／異常検知・復旧機能／その他
   - 各消費者が **`IOptions<T>`（起動時1回バインド）か `IOptionsMonitor<T>`／`IConfiguration`
     （変更追従）か、それとも File.ReadAllText 等の直接読取か** を特定する。
   - ここが本件の最重要ポイント。**起動時1回バインド（`IOptions<T>` singleton 等）だと、
     APIでファイルを書き換えても再起動まで反映されない。**
   - `IOptionsMonitor<T>` を使っている場合も、**利用箇所が毎回 `CurrentValue` を参照して
     いるか**を確認する（起動時に `CurrentValue` を一度ローカル変数やフィールドへ控えて
     使い回していると、Monitor でも新値に追従しない）。
     参考: https://learn.microsoft.com/en-us/aspnet/core/fundamentals/configuration/options
3. **`WebApplication.CreateBuilder`（または `Host.CreateDefaultBuilder`）を使っているか**
   → 既定で appsettings.json は `reloadOnChange: true` で読み込まれる。
     カスタム構成で reloadOnChange が false ならファイル変更が IConfiguration に反映されない。
3b. **更新対象ファイルが実効値の「正本」であること**（P1）
   構成は後から登録されたプロバイダーが優先される。以下のいずれかが
   `OperationProgression` を上書きしていると、appsettings.json を書き換えても
   **実行時値は変わらない**。全て確認し、上書きが無いことを確認条件とする:
   - `appsettings.{Environment}.json`（例: `appsettings.Production.json`）に
     `OperationProgression` 節が存在しないか（現地の `ASPNETCORE_ENVIRONMENT` 値も確認）
   - 環境変数（`OperationProgression__...` 形式）による上書きが無いか
   - 独自の `ConfigurationProvider`（DB・別ファイル等）を追加登録していないか
   - `Program.cs` での構成プロバイダーの**登録順**（appsettings.json より後に
     同キーを供給するものが無いか）
   上書き元が見つかった場合は実装を止めて報告し、「どのファイルを正本とするか」を協議する。
4. **既存エンドポイントの実装様式**（Controller か Minimal API か、ルーティング規約、
   `/api/xxx` の命名、既存の PUT エンドポイント＝「次の進行IDをPUT」の書き方）
   → 新APIは既存様式に揃える。
5. **appsettings.json にコメント・末尾カンマ・特殊フォーマットが無いか**
   → 既定の `JsonNode.Parse` はコメント・末尾カンマで例外になる。存在する場合は
     `JsonDocumentOptions { CommentHandling = Skip, AllowTrailingCommas = true }` で
     読めるが、**書き戻し時にコメント・末尾カンマは消える**ため、有るなら方式を協議する
     （本指示書の前提は「どちらも無し」）。

---

## 2. API仕様

### エンドポイント
```
PUT /api/updateTimetable?id={進行ID}&durationSeconds={秒数}
```
- 例: `PUT http://localhost:5000/api/updateTimetable?id=1&durationSeconds=20`
- 【方針】更新系なので **PUT とする**（既存に「次の進行IDをPUT」があり、投影アプリは
  PUT を既に使えるはず）。パラメータは投影アプリ実装を単純にするためクエリ文字列のまま。
- **GET での実装は不可**。状態変更を GET にすると、ブラウザのアドレスバー入力・
  プリフェッチ・リンク巡回等から意図せず実行され得るため。
  （旧版指示書の「GET 許容」は撤回。撤回理由: 上記の意図しない実行リスク。）

### 入出力契約（I/O契約）
- **入力**: `id`（int・必須）, `durationSeconds`（int・必須）
- **出力**: JSON（下記）
- **副作用**: `appsettings.json` の `OperationProgression` 内・該当 id の
  `durationSeconds` **1項目のみ**を書換え。他のキー（Logging / ConnectionStrings /
  他の行程の値）は一切変更しない。DB 書込みなし。

### レスポンス
成功（200）:
```json
{ "success": true, "id": 1, "oldDurationSeconds": 15, "newDurationSeconds": 20 }
```
エラー:
| 条件 | ステータス | メッセージ例 |
|---|---|---|
| id が OperationProgression に存在しない | 404 | `指定された進行IDが見つかりません` |
| id / durationSeconds が欠落・非整数 | 400 | `パラメーターが不正です` |
| durationSeconds が範囲外 | 400 | `durationSeconds は 1〜3600 の範囲で指定してください` |
| ファイル読書き失敗・設定ファイル破損 | 500 | `設定ファイルの更新に失敗しました` |

- 500系で捕捉する例外は `IOException` だけでなく **`UnauthorizedAccessException`
  （ACL・読取専用属性）と `JsonException`（設定ファイル破損）** も対象にする。
- **内部例外の詳細（例外メッセージ・スタックトレース・ファイルパス）をレスポンスに
  露出させない**。レスポンスは上記の汎用メッセージ固定とし、詳細はサーバーログにのみ出す。

- 【方針】範囲は定数 `MinDurationSeconds = 1` / `MaxDurationSeconds = 3600` として定義
  （マジックナンバー禁止）。実運用の上限が別にあるならユーザーに確認して差し替える。
- 【要確認→ユーザー判断】更新可能な id を注水・排水の行程だけに**ホワイトリスト制限するか**。
  本指示書の既定は「制限なし（全行程可）」。制限する場合は許可IDを定数配列で持つ。

---

## 3. 実装構成

### 配置（E12: 置き場所を明示）
- ロジックは Controller 内に書かず、**`TimetableService`（新規サービスクラス）**に置き、
  DI 登録（**Singleton**。§4 のロック共有のため必須）。
- Controller（または Minimal API ハンドラ）は入力検証と HTTP 変換のみ。

### appsettings.json のパス解決（本件の核心）
- **`IHostEnvironment.ContentRootPath` + `"appsettings.json"`** で解決する。
  これにより PC ごとの配置パス差異はサーバー側で自動解決される（ハードコード禁止）。
- 発行（publish）環境では ContentRootPath は exe 配置ディレクトリになる。
  【要確認】現地の起動方式（IIS / Windows サービス / コンソール）で ContentRootPath が
  appsettings.json の実ディレクトリと一致することを、実機で 1 回検証する。

### 書換え処理（TimetableService.UpdateDurationAsync）
1. `SemaphoreSlim(1,1)`（サービスのインスタンスフィールド）で排他を取る
   （同時呼び出しでのファイル破壊防止）。
   **`WaitAsync()` 成功後の全処理（手順2〜8）を `try/finally` で囲み、`finally` で
   必ず `Release()` する**。手順8の tmp 削除 finally とは別に、Release は最外殻の
   finally に置く（例外時に Release されない実装だと、**一度500系エラーが起きた
   だけで以後の全更新リクエストが永久待機**する障害に直結する）。
2. `File.ReadAllText` → `System.Text.Json` の **`JsonNode`** でパース
   （POCO への丸ごとデシリアライズは未知キーを落とすため禁止。JsonNode なら
   関知しないキーがそのまま保たれる）。
3. `OperationProgression` から該当 id の要素を探す。無ければ 404 相当を返す。
4. 旧値を控える。**新値が旧値と同じ場合は書込みをスキップ**し、200（old==new）を
   即返す（同値更新の no-op 化。不要なバックアップ更新と構成リロードの発火を防ぐ）。
5. `durationSeconds` のみ差し替え。
6. **アトミック書込み**: 同ディレクトリに一時ファイル（例 `appsettings.json.tmp`）として
   `WriteIndented = true` で書き出し → `File.Replace(tmp, appsettings.json, backup)` で差替え。
   `File.WriteAllText` での直接上書きは禁止（書込み途中のクラッシュで設定ファイル全損
   → アプリ起動不能になるため）。
7. `File.Replace` の第3引数で **`appsettings.json.bak` を毎回残す**（直前1世代のバックアップ）。
8. 途中で例外が出た場合も、**`finally` で一時ファイルの削除を試みる**
   （削除自体の失敗は握りつぶしてログのみ。次回呼出しは tmp 残留があっても上書きで成功すること）。

### write-set（E5）
| 対象 | 操作 |
|---|---|
| `appsettings.json` › `OperationProgression[該当id].durationSeconds` | update（これのみ） |
| `appsettings.json` › 上記以外の全キー | 不変（JsonNode 経由で保持） |
| `appsettings.json.bak` | create/overwrite（直前世代バックアップ） |
| DB・他ファイル | 変更なし |

※ 整形（インデント・キー順）は JsonNode の再シリアライズで変わり得る。
  キー順は JsonNode が挿入順を保持するため実質維持されるが、**コメントは消える**。
  §1-5 でコメント有無を確認し、有るなら方式を協議（本指示書の前提はコメント無し）。

### 複数プロセス間の競合（P2）
Singleton の `SemaphoreSlim` で防げるのは**同一プロセス内**の競合のみ。
IIS の複数ワーカープロセス・再起動時の旧新プロセス重複・外部ツールでの手編集には効かない。
- 【運用前提（本指示書の既定）】**HustechWebAPI は単一プロセスで動作し、稼働中に
  外部から appsettings.json を編集しない**ことを前提とする。
  §1 の確認で IIS ホストだった場合は、**アプリケーションプールのワーカープロセス数が
  1（Web Garden 無効）であること・オーバーラップリサイクル設定**を確認し、
  結果を報告に含める。
- 前提が満たせない（複数ワーカー等の）場合は、実装を止めて報告のうえ、
  プロセス間ファイルロック（`FileStream` 共有ロック等）／更新直前の変更検知
  （読込時タイムスタンプ比較）／一意な tmp ファイル名（PID+GUID）の導入を協議する。

---

## 4. 反映経路（保存値と実行時値を混同しない）

- **保存値**: appsettings.json 上の `durationSeconds`（本APIが書換える対象）。
- **実行時値**: 自動進行機能が行程遷移の待ち時間として実際に使う値。
- 両者をつなぐのが構成リロード。§1-2 の確認結果で分岐する:
  - 消費者が `IConfiguration` / `IOptionsMonitor<T>` / 都度ファイル読取
    → reloadOnChange により**次回読込時に自動反映**。追加実装不要。
  - 消費者が `IOptions<T>` や起動時キャッシュ
    → **そのままでは再起動まで反映されない**。該当消費者を `IOptionsMonitor<T>`
      （または都度読取）へ変更するのを本タスクに含める。Monitor 化する場合は
      **値を控えず、使う箇所で毎回 `CurrentValue` を参照する**形にする。
      変更が広範囲に及ぶ場合は実装前に報告し、スコープを協議する。
- 【方針】運転中（行程進行中）でも書込みは常時許可。反映は「次にタイムテーブルを
  読み込むタイミング」からで良い（進行中の行程の残り時間を動的に変えることは要求しない）。
  実行中の行程に即時反映が必要なら別タスク。

## 不変条件（禁止事項）
- `OperationProgression` の該当 `durationSeconds` 以外のキーを変更・削除しない。
- `File.WriteAllText` による appsettings.json の直接上書きをしない（必ず tmp → Replace）。
- appsettings.json のパスをハードコードしない（ContentRootPath から解決）。
- 進行ID（現在の進行状態）そのものを本APIで変更しない（それは既存のID更新機能の責務）。
- DB には一切書き込まない。

## 不採用案（出戻り防止）
- **投影アプリが JSON を直接編集する案**: PCごとにパスが異なり配布・保守不能のため不採用（要件どおり）。
- **タイムテーブルを別ファイル（timetable.json）へ分離する案**: 反映経路と運用が既に
  appsettings.json 前提のため今回は不採用。将来 Logging/接続文字列と分離したくなったら別タスク。
- **POCO 丸ごとデシリアライズ→再シリアライズで書き戻す案**: モデルに無いキーが消えるため不採用。

---

## 5. 完了条件（観測可能な値で）

1. `PUT /api/updateTimetable?id=1&durationSeconds=20` が 200 を返し、
   レスポンスに old/new の両値が入る。
2. 呼出し後の appsettings.json をエディタで開き、
   - 該当 id の `durationSeconds` が 20 になっている
   - **他のキー（Logging / ConnectionStrings / 他行程）が変更前と一致**している。
     ここでの「一致」は**テキスト（バイト）一致ではなく JSON としての意味的一致**
     （インデントやキー再整形は許容。検証は `JsonNode.DeepEquals` 相当、
     または両者をパースした構造比較で行う）。
3. 存在しない id → 404、`durationSeconds=0`・`-5`・`abc`・欠落 → 400 が返り、
   **いずれの場合もファイルが書き換わっていない**。
4. 同一リクエストを2回連続実行しても 200（冪等。2回目は old==new）。
   **2回目は書込みスキップ**となり、ファイルの更新日時と `appsettings.json.bak` が
   1回目から変化していないこと。
5. 並列で 2 リクエスト投げても appsettings.json が破損しない（JSON としてパース可能）。
6. **反映確認**: 更新後、自動進行機能が次回サイクルで新しい待ち時間を使うことを
   実機ログ（または進行ID遷移の実測時間）で確認。※ §4 の消費者確認の結果、
   再起動が必要な実装だった場合は、消費者側の追従改修まで込みで本条件を満たすこと。
7. API サーバー再起動後も新値が保持されている（appsettings.json に永続化されている）。
8. `appsettings.json.bak` が生成され、直前の内容を保持している。
9. §1-3b の確認結果（環境別 JSON・環境変数・独自プロバイダー・登録順のいずれも
   `OperationProgression` を上書きしていない＝appsettings.json が実効値の正本である）が
   報告に含まれている。
10. 待受アドレスが「アクセス範囲と認証」節で決めた方式どおりであること
    （端末内のみの場合: `netstat` 等で 127.0.0.1／::1 のみの待受を確認）。

### スコープ外（残ってよいこと）
- 投影アプリ側の設定パネル UI 改修（本APIを呼ぶ側の実装）は別タスク。
  本タスクは API の提供と curl 等での動作確認まで。
- 進行中の行程への即時反映（残り時間の動的変更）は保証しない。

### アクセス範囲と認証（P1: localhost と閉域LANを混同しない）
「端末内からのみ」か「LAN内の別端末からも呼ぶか」で要件が変わる。
§1 の確認時に **既存APIの待受アドレス（`applicationUrl` / `--urls` / IIS バインド）と
投影アプリ・PLCコントローラーの呼出し元（同一PCか別端末か）** を特定し、以下で分岐する:
- **端末内のみで足りる場合**: `127.0.0.1`／`::1` のみで待ち受けることを完了条件に含める
  （`0.0.0.0` や `*` での待受は不可）。認証は不要。
- **LAN内の別端末から呼ぶ場合**: 認証なしの全開放は不可。既存APIに認証・APIキーの
  仕組みがあればそれに揃え、無ければ最低限 **固定APIキー（ヘッダ）または呼出元IP制限**
  のいずれかを付ける（方式は確認結果を添えて協議）。
- 既存API群がすでに LAN 開放されている場合でも、本APIは**設定ファイルを書き換える
  更新系**であることを踏まえ、上記いずれかの保護を推奨（最終判断はユーザー協議）。

---

## 6. テスト観点（失敗系を厚く）

- 成功系: 注水 id・排水 id それぞれで更新→ GET系API／ファイル実体で確認。
- 失敗系: 上記完了条件 3・5 のほか、
  - appsettings.json を読取専用にした状態で呼出し → 500 が返り、ファイルは無傷。
  - **500 発生後、（読取専用を解除して）次の正常リクエストが成功する**
    （= 例外経路で `SemaphoreSlim.Release()` が漏れていないことの検証。永久待機になる実装を弾く）。
  - tmp ファイルが残留した状態（前回クラッシュ想定）からの呼出しが成功する。
- 「次の操作後」の検証: 更新 → **自動進行を1周させた後** → 再度更新、が正常に通る
  （リロードとの競合でファイルが壊れない）。
