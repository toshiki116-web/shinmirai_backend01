# BUG-009: エラー状態の筐体が「正常」表示に戻る問題の修正指示書（heartbeat の warning 巻き戻し防止）

作成日: 2026-08-18
対象リポジトリ: shinmirai_backend01（API のみ。web 変更なし）

> **実装者向け原則**: この指示書に書かれていない抽象化・依存・ファイル・エンドポイントを追加しない。
> 迷ったら最小を選び、判断を指示書作成者に差し戻す。

---

## 0. バグの内容と真因

### 症状（ユーザー報告 2026-08-18）
筐体詳細画面（例: https://fhwm.jp/units/UNIT-B2EEEC15 ）で、筐体がエラー状態になっているのに
ステータスバッジが「正常」のまま表示される。

### 真因【確認済】
表示チェーン（API `findOne` → web `statusLabels[unit.status]`）にバグはない。DB の `Unit.status` 自体が
参照時点で `normal` に戻っているのが原因。経路は次の通り:

1. 筐体が `POST /api/device/alerts` に error/critical アラートを送信
   → `sendAlert` が `status: 'warning'` に更新（`apps/api/src/device/device.service.ts:193`）
2. 次の定期 heartbeat で筐体が `status: 'normal'` を自己申告
   → `sendHeartbeat` の上書きガード（`device.service.ts:155`）は `notIn: ['maintenance', 'deleted']`
   しか保護しておらず、**`warning` は即座に `normal` へ巻き戻される**

この「アラートで warning → 次の通常 heartbeat で normal に戻る」経路は、
`unit-maintenance-status-plan.md` の §0-2 で既知の挙動として明記し当時は許容と判断したが、
**2026-08-18 のユーザー再判断により、本バグ修正で塞ぐ**（§0-2 の許容判断を上書きする）。

### 副次的な問題【確認済】
`HeartbeatDto.status` は `@IsString` のみで値の検証がなく（`apps/api/src/device/dto/heartbeat.dto.ts`）、
筐体クライアントが `'error'` 等の非正規値を送ると `Unit.status` にそのまま保存される。
非正規値は `statusCounts`（4値固定）の集計から漏れ、次の heartbeat で上書きされるまで残る。
※ 筐体クライアント（別コードベース・Hustech 管理）が実際に何を送っているかは**未確認【推定】**。
本修正ではどちらのケースでも症状が出ないように両方塞ぐ。

---

## 1. データライフサイクルと不変条件

### Unit.status の流れ（再パース経路なし・単純な enum 文字列）
```
書き込み: heartbeat(device) / sendAlert(device) / 管理画面PATCH(admin) / 論理削除(admin)
    → Unit.status（DB上は制約なしの String カラム。アプリ上の正規値は
       normal/warning/stop/maintenance/deleted の5値で、DB enum ではない）
読み取り: admin findAll(一覧+statusCounts groupBy) / findOne(詳細)
    → web 各画面が statusLabels[status] で表示（units一覧・筐体詳細・monitoring・拠点詳細）
```

### 不変条件（修正後に必ず成立させる）
1. **sendHeartbeat 内で status を書くのは、where に `status: { notIn: ['warning', 'maintenance', 'deleted'] }`
   を含む単一 UPDATE 文のみ**。フォールバック・未知値経路は `lastSeenAt` にしか触れない。
   （sendAlert・管理画面 PATCH・論理削除による status 書き込みは本不変条件の対象外で、現行のまま）
   （既存の maintenance ガードの notIn に `'warning'` を加える形。読み取り→判定→書き込みの分離は
   競合窓を作るため禁止。現行実装と同じ「条件付き updateMany 1文」を維持する）
2. **`warning` / `maintenance` は heartbeat の自己申告では解除されない**。解除経路は
   管理画面 PATCH（`UpdateUnitDto.status`）と、例外として sendAlert の error/critical による
   `maintenance → warning` 強制上書き（既存挙動・変更しない）の 2 つのみ。
3. **heartbeat が 4 値（normal/warning/stop/maintenance）以外の値を `Unit.status` に保存することはない**。
4. **既存 DTO 検証（`status` が非空文字列・`sentAt` が有効な日時文字列）を通過するリクエストは、
   `status` の値がどんな文字列でも 400 にせず、`lastSeenAt` を必ず更新する**
   （lastSeenAt が止まると監視上の最終通信表示が壊れるため）。
   ※ status 欠落・空文字・非文字列・不正日時は現行どおり ValidationPipe が 400 にする。これは変更しない。

### sendAlert は変更しない（従来方針の維持）
`sendAlert` の「error/critical で無条件に `status: 'warning'` + `alertMessage` 設定」は現行のまま。
maintenance 中でもアラートで warning に切り替わる挙動も従来どおり（2026-08-07 ユーザー選択済み）。

---

## 2. 修正内容

変更ファイルは **3 つのみ**: `device.service.ts` / `device.service.spec.ts` / `BUGS.md`。

### 2-1. `apps/api/src/device/device.service.ts` — sendHeartbeat のみ変更

現行:

```ts
async sendHeartbeat(device: UnitWithSite, dto: HeartbeatDto) {
  const sentAt = new Date(dto.sentAt);

  const overwritten = await this.prisma.unit.updateMany({
    where: { unitId: device.unitId, status: { notIn: ['maintenance', 'deleted'] } },
    data: { status: dto.status, lastSeenAt: sentAt },
  });

  if (overwritten.count === 0) {
    await this.prisma.unit.updateMany({
      where: { unitId: device.unitId },
      data: { lastSeenAt: sentAt },
    });
  }
  // ...応答は変更しない
}
```

修正後の仕様:

1. **正規化**: `dto.status` が `'error'` または `'critical'` の場合は `'warning'` として扱う
   （アラートレベルと同義の値を heartbeat に載せてくるクライアント実装への防御【推定に基づく方針】）。
2. **許容リスト判定**: 正規化後の値が `['normal', 'warning', 'stop', 'maintenance']` に含まれる場合のみ、
   status 書き込み用の updateMany（下記 where 条件）を実行する。
   含まれない場合は status を書かず、`logger.warn` で **受信した生の値と unitId** を記録し
   （実クライアントの送信値を本番ログで観測するため）、`lastSeenAt` のみ更新する。
3. **ガード拡張**: status 書き込み updateMany の where を
   `{ unitId, status: { notIn: ['warning', 'maintenance', 'deleted'] } }` に変更する。
4. **フォールバック**: count === 0 のときは現行どおり `lastSeenAt` のみ更新（status に触れない）。
5. 応答（`received/siteId/siteName`）・許容リスト定数以外のメソッドは一切変更しない。

実装イメージ（このまま写経してよい。ログ文言は日本語）:

```ts
const HEARTBEAT_WRITABLE_STATUSES = ['normal', 'warning', 'stop', 'maintenance'];

async sendHeartbeat(device: UnitWithSite, dto: HeartbeatDto) {
  const sentAt = new Date(dto.sentAt);

  // error/critical はアラートレベル相当の自己申告とみなし warning として扱う
  const normalizedStatus =
    dto.status === 'error' || dto.status === 'critical' ? 'warning' : dto.status;

  if (HEARTBEAT_WRITABLE_STATUSES.includes(normalizedStatus)) {
    // 書き込み時点で warning/maintenance/deleted でない行に限り status を更新する。
    // warning の解除は管理画面の「正常」明示操作のみ（BUG-009: heartbeat による巻き戻し防止）
    const overwritten = await this.prisma.unit.updateMany({
      where: { unitId: device.unitId, status: { notIn: ['warning', 'maintenance', 'deleted'] } },
      data: { status: normalizedStatus, lastSeenAt: sentAt },
    });

    if (overwritten.count > 0) {
      return { received: true, siteId: device.siteId ?? null, siteName: device.site?.siteName ?? null };
    }
  } else {
    this.logger.warn(
      `未知のheartbeatステータスを受信: unit=${device.unitId} status=${dto.status}（statusは更新せずlastSeenAtのみ更新）`,
    );
  }

  // warning/maintenance/deleted 中、または未知の値の間は lastSeenAt のみ更新する
  await this.prisma.unit.updateMany({
    where: { unitId: device.unitId },
    data: { lastSeenAt: sentAt },
  });

  return { received: true, siteId: device.siteId ?? null, siteName: device.site?.siteName ?? null };
}
```

※ 応答オブジェクトの二重記述を避けたい場合は最後に 1 回だけ return する形に整えてよいが、
「status を書く UPDATE は 1 箇所・フォールバックは lastSeenAt のみ」の構造は崩さないこと。

### 2-2. `apps/api/src/device/device.service.spec.ts` — テスト修正・追加

**手順: 再現テスト（下記 a）を先に追加し、修正前に fail することを確認してから 2-1 を実装する**
（bug-fix スキルのテストファースト。fail 確認の実行結果を完了報告に含めること）。

a. 【再現テスト・新規】warning 巻き戻し防止（ユーザー症状を状態レベルで直接検証する）:
   where 句の文字列比較ではなく、**行の状態を持つステートフルモック**で検証する。
   spec 内に次の小さなフェイクを用意する（describe ローカルのヘルパーでよい。新ファイル不可）:

   ```ts
   // Prisma updateMany の semantics を status/lastSeenAt に限って再現するフェイク。
   // where.status.notIn に現在値が含まれる場合は count: 0 を返し data を適用しない
   function createStatefulService(initialStatus: string) {
     const row = { status: initialStatus, lastSeenAt: null as Date | null };
     const updateMany = jest.fn(async ({ where, data }: any) => {
       if (where.status?.notIn?.includes(row.status)) return { count: 0 };
       if (data.status !== undefined) row.status = data.status;
       row.lastSeenAt = data.lastSeenAt;
       return { count: 1 };
     });
     // ...既存 createService と同様に DeviceService を組み立てて返す
     return { service, row, updateMany };
   }
   ```

   再現テスト本体: `initialStatus: 'warning'` で `sendHeartbeat(device, { status: 'normal', sentAt })`
   を呼び、**`row.status` が `'warning'` のまま**であり、`row.lastSeenAt` が更新されていること。
   （現行コードは notIn に `'warning'` が無いためフェイクが data を適用し `row.status` が
   `'normal'` になり fail する＝症状そのものの再現。修正後は pass）
   あわせて `initialStatus: 'normal'` + heartbeat `'stop'` → `row.status === 'stop'`
   （正常系の自己申告が引き続き反映されること）も同ヘルパーで 1 件入れる。
   ※ ValidationPipe・実 DB はこの spec では検証不能（本プロジェクトに e2e 基盤なし・既存方針どおり）。
b. 【新規】`it.each(['error', 'critical'])`: heartbeat がこれらを送ったとき、
   updateMany の `data.status` が `'warning'` に正規化されていること。
c. 【新規】未知値（例: `'running'`）: status 書き込み updateMany が呼ばれず、
   `lastSeenAt` のみの updateMany が 1 回だけ呼ばれること（`data` に `status` キーが無いことを検証）。
d. 【既存修正】既存の heartbeat テスト 3 件（`overwrites the status with %s` /
   `updates only lastSeenAt when the unit is under maintenance (status=%s)` ほか）の
   期待 where 句を新しい notIn（`'warning'` 追加）に更新する。
   「DB 非 maintenance＋heartbeat が maintenance 自己申告→反映」ケースは削除せず維持する。
e. heartbeat 以外のテスト（sendAlert・activate 等）は変更しない。

### 2-3. `BUGS.md` — BUG-009 を追記

既存テンプレートに従い追記（ID は BUG-009 で確定。発生日 2026-08-18）:
- **症状**: 筐体がエラー状態（error/critical アラート発生）でも筐体詳細のステータスが「正常」表示のまま
- **原因**: sendAlert が設定した `warning` を、次の heartbeat の `normal` 自己申告が上書き
  （上書きガードが maintenance/deleted のみ対象だった）。heartbeat status の値検証が無く
  非正規値がそのまま保存され得る問題も併存
- **再現テスト**: `apps/api/src/device/device.service.spec.ts` の該当 test 名を記載

---

## 3. write-set（E5）

| テーブル | カラム | 操作 | 経路・条件 |
|---|---|---|---|
| units | status, last_seen_at | update | heartbeat・正規化後の値が 4 値のとき、`status notIn ('warning','maintenance','deleted')` の行のみ |
| units | last_seen_at | update | heartbeat フォールバック（上記 count=0）・未知値受信時 |

- create / delete なし。他テーブルなし。migration なし。
- 1 リクエストあたり最大 2 UPDATE 文（status 条件付き更新が count=0 のときのみフォールバックで
  lastSeenAt 更新が走る）。**status の条件判定と書き込みは 1 文内で原子的**であり、フォールバックは
  lastSeenAt にしか触れないため、2 文の間に競合が起きても status 不整合は生じない → transaction 不要。

## 4. 消費者一覧（status を読む側 — すべて確認済・変更不要）

| 経路 | 参照方法 | 影響 |
|---|---|---|
| admin `findAll`（`units.service.ts:28`） | `not: 'deleted'` 除外 + status 絞り込み + `groupBy` の statusCounts（4値固定） | warning は既存カウント対象。変更不要。warning 滞在が長くなる分、警告カウントの表示時間が延びる（意図どおり） |
| admin `findOne`（`units.service.ts:83`） | 生値をそのまま返却 | 変更不要 |
| web 筐体一覧 / 筐体詳細 / monitoring / 拠点詳細 | `statusLabels[status]`（warning=「警告」赤バッジ定義済み） | 変更不要 |
| web 編集モーダル `unit-dialog.tsx` | normal/maintenance トグル + `statusTouched`。warning 中は両方非ハイライト、「正常」選択で解除（既存の確認済みクリア補足文あり） | 変更不要。**warning の解除操作はこの既存 UI がそのまま担う** |
| device heartbeat 応答 / sendAlert / メール通知 `notifyIncident` | status 非依存 or 書き込みのみ | 変更不要 |

## 5. 修正後の挙動で「許容する」こと（仕様として明記）

1. **warning 中は heartbeat の `stop` / `maintenance` 自己申告も反映されない**（status は warning のまま）。
   停止の事実は lastSeenAt・アラート履歴で観測できる。管理者が「正常」設定した後の heartbeat から反映再開。
2. **エラーが自然復旧しても、管理者が管理画面で「正常」を設定するまで「警告」表示が残る**。
   これは alertMessage で採用済みの「管理画面からの明示操作＝確認済み（acknowledge）」モデルに揃えた意図的挙動。
3. heartbeat の `'error'`→`'warning'` 正規化で warning になった場合、アラートが別途届いていなければ
   `alertMessage` は null のまま（警告バッジのみ表示・編集モーダルの補足文は出ない）。解除操作は同じ。

## 6. 没にした案（出戻り防止）

- **管理画面から heartbeat API を叩いて更新する案**: 認証系統が別（device_token）＋無条件上書き問題で不採用（2026-08-07 判断済み）。
- **`HeartbeatDto.status` に `@IsIn` を追加して 400 で弾く案**: 旧筐体クライアントの heartbeat が全滅し
  lastSeenAt 更新まで止まる（監視が壊れる）ため不採用。正規化・無視はサービス層で行う。
- **severity 優先度モデル（状態遷移の順位表）導入案**: 本バグには notIn 拡張1語で足りるため過剰と判断し不採用。

## 7. スコープ外（やらないこと）

- `HeartbeatDto` の変更（`@IsIn` 追加を含む）
- `sendAlert` の変更（maintenance 中に warning 化する既存挙動も維持）
- web（フロントエンド）の変更一切
- 新カラム・migration・新エンドポイント・`statusLabels` の整理
- 筐体クライアント（Hustech 側コードベース）の改修
- 既存 DB に非正規値（`'error'` 等）が残っている場合のデータ修復
  （次の heartbeat で自然に上書き解消される。残存が観測されたら別タスク）

## 8. 完了条件（観測可能なもののみ）

1. 再現テスト（§2-2 a）が**修正前に fail、修正後に pass** すること（両方の実行記録を報告に含める）
2. `apps/api` の jest 全 suite が pass（既存 55 件 + 新規。実行は fnm 配下の node で
   `node node_modules/jest/bin/jest.js` — PATH の node は v0.10 の罠あり）
3. `apps/api` の `tsc --noEmit` エラー 0
4. `BUGS.md` に BUG-009 が追記されている
5. コミットメッセージ: `[fix] エラー状態の筐体がheartbeatで正常表示に戻るのを防止 (BUG-009)`

### デプロイ後の本番検証（実装スコープ外・人手で実施する項目の列挙）
- デプロイは **api のみ**（web 変更なし・順序制約なし。taskdef は describe で現行リビジョン確認→維持 + force-new-deployment）
- UNIT-B2EEEC15 でアラート発生中に筐体詳細が「警告」表示のまま維持され、次の heartbeat 後も「正常」に戻らないこと
- 管理画面で「正常」を設定すると警告表示・alertMessage がクリアされ、以降の heartbeat 反映が再開すること
- CloudWatch ログに「未知のheartbeatステータス」warn が出るかを観測し、筐体クライアントの実送信値を確認する
  （出る場合はその値を記録し、必要なら別タスク化）
