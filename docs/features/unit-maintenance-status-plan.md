# CodeX向け指示書: 筐体ステータスを管理画面から「正常／メンテナンス中」に切り替えられるようにする

- **作成日**: 2026-08-07
- **作成**: Claude（プラン・指示書担当）
- **実装**: CodeX
- **対象**: `apps/api`（NestJS）＋ `apps/web`（Next.js）※Prismaスキーマ変更なし・マイグレーション不要
- **本番環境**: 大阪（ap-northeast-3）・自前ALB+Fargate

---

## 0. 背景（必読）

### 現状の問題
筐体詳細画面（例: `/units/UNIT-50511EC0`）の編集ウィンドウに、筐体の稼働ステータス（`normal`/`warning`/`stop`/`maintenance`）を変更する手段が無い。`POST /api/device/heartbeat`（筐体アプリ専用API）が唯一の書き込み経路であり、管理画面からは設定できない。

ユーザーからは「管理画面の編集ウィンドウに『正常』『メンテナンス中』を設定できる項目を追加し、`POST /api/device/heartbeat` でステータスを更新する」という実装案が提示されたが、調査の結果**この方法は採用しない**（理由は§0-1）。

### §0-1 ユーザー提案方式を採用しない理由（確定・Claude調査済み）
1. **認証境界の不一致**: `POST /api/device/heartbeat` は `DeviceAuthGuard`（筐体固有の `device_token` によるBearer認証、[device.controller.ts:50-57](../../apps/api/src/device/device.controller.ts#L50)）で保護された筐体アプリ専用エンドポイント。管理画面はJWT+ロール（`@Roles('master','editor')`）の別系統であり、管理画面バックエンドが筐体になりすましてこれを叩く設計は採用しない。
2. **書き込みの競合（対策なしでは実質機能しない）**: `sendHeartbeat` は受信した `status` を**無条件で**DB上書きする（[device.service.ts:149-156](../../apps/api/src/device/device.service.ts#L149)）。筐体アプリは以後も定期的にheartbeatを送り続けるため、対策なしに管理画面から `maintenance` をセットしても、次の通常heartbeatで上書きされて消えてしまう。

### 採用方針（ユーザー判断済み・2026-08-07回答）
1. 管理画面からのステータス変更は、既存の `PATCH /api/admin/units/:unitId`（`UpdateUnitDto`）に**新しいフィールド `status` を追加**する形で実装する（DBの `status` 列へ直接書き込み。新しいエンドポイント・新しいDBカラムは作らない）。
2. `sendHeartbeat` に**上書き防止の最小ガードを追加**する: DB上の現在の `status` が `'maintenance'` の行に限り、通常heartbeatが送ってくる非maintenance値では `status` を上書きしない（`lastSeenAt` は従来通り毎回更新）。**これは「通常heartbeatによる無条件上書き」だけを防ぐものであり、次項の重大アラートによる `warning` への切り替えは妨げない。**
3. `sendAlert`（重大アラート受信時に `status:'warning'` へ強制上書きする既存ロジック、[device.service.ts:178-186](../../apps/api/src/device/device.service.ts#L178)）は**変更しない**。メンテナンス中でも実際の異常（error/critical）は見逃さず警告表示に切り替わるべき、というユーザー判断による。

### §0-2 メンテナンス解除の実際の挙動（重要・レビュー指摘を受けて明文化）
上記2・3を組み合わせると、実際に起こり得る遷移は次の2通りである。
- `maintenance` →（通常heartbeat、非maintenance値）→ **`maintenance` のまま**（2のガードが働く）
- `maintenance` →（重大アラート受信）→ `warning` →（次の通常heartbeat）→ **`normal`**（3は変更しないため警告への切り替えは通る。`warning` になった時点で2のガード対象＝`status==='maintenance'`から外れるため、以降は通常のheartbeat上書きが再開する）

つまり「メンテナンス中は管理画面を操作しない限り絶対に変化しない」わけではない。**「ルーティンなheartbeatの雑音では消えないが、実際に重大アラートが来た場合はメンテナンス表示より異常検知を優先し、その後は通常運用（heartbeatによる上書き）に戻る」という仕様**であり、ユーザーが選んだ「重大アラート時は警告に切り替える」の論理的帰結として意図的に許容する（実装者が「矛盾では」と迷わないよう明記）。メンテナンスを継続したい場合は、アラート対応後に管理画面から改めて `maintenance` を設定し直す運用になる。なお、この経路で `status` が自動的に `normal` へ戻っても、アラート時にセットされた `alertMessage` は消えずに表示され続ける（未確認警告として意図的に残す。管理画面から「正常」を明示設定したときにのみクリアされる。§2-2参照）。

---

## 1. 設計方針

### 1-1. データモデル（変更なし）
`Unit.status` はPrismaスキーマ上ただの `String` カラムで、DBレベルの値制約は無い（[schema.prisma:69](../../apps/api/prisma/schema.prisma#L69)、デフォルト `'normal'`）。アプリ側の慣習として `normal`/`warning`/`stop`/`maintenance`/`deleted` の5値が使われているが、これは強制ではない（`HeartbeatDto.status` も `@IsString()` のみで実際は任意の文字列を受理できる。[heartbeat.dto.ts:16-19](../../apps/api/src/device/dto/heartbeat.dto.ts#L16)。この既存の緩さは本タスクでは変更しない）。一覧画面の集計（`statusCounts`）・フィルタ（`UNIT_STATUSES`）は既に `maintenance` を織り込み済み（[units.service.ts:60-72](../../apps/api/src/admin/units/units.service.ts#L60)）。**マイグレーション不要**。

### 1-2. 管理APIでの許容値は `normal`/`maintenance` の2値のみ
`warning`/`stop`/`deleted` は、それぞれ既存の別経路が正規の書き込み元であり続ける（`warning`=`sendAlert`、`deleted`=論理削除 `remove()`、`stop`=筐体アプリのheartbeat）。管理画面からこれらを直接設定する機能は**今回追加しない**（ユーザー要望が「正常」「メンテナンス中」の2値のみのため）。バリデーションで `normal`/`maintenance` 以外を拒否することで、管理者が誤って `warning`/`deleted` 等を設定できないようにする。

### 1-3. `UpdateUnitDto` に `status` を追加する（新エンドポイントは作らない）
`licenseStatus` は `PATCH /:unitId/license` という専用エンドポイントを持つが、これは詳細画面に**編集モーダルの外の専用インラインUI**を持ち、`licenseExpiredAt` という付随フィールドもあるための構成。
今回の `status` は、**編集モーダル内**で `connectionMode` と全く同じ見た目・同じ送信経路（トグル→`saveUnit()`→単一の `updateUnit` 呼び出し）で扱う想定であり、`connectionMode` と同じ形（`UpdateUnitDto` に1フィールド追加）が最小差分。**新しいコントローラーメソッド・新しいDTOファイル・新しいAPIクライアント関数は作らない。**

### 1-4. デプロイ順序は「api→web」（PC UUID読み取り専用化のときと逆方向）
`main.ts` の ValidationPipe は `whitelist:true, forbidNonWhitelisted:true`（[main.ts:27-29](../../apps/api/src/main.ts#L27)）。
今回は**フィールドの追加**なので:
- 旧web（statusを送らない）→新api: 無害（新フィールドは `@IsOptional()`）
- **新web（statusを送る）→旧api: 危険**（旧 `UpdateUnitDto` に `status` が無いため `forbidNonWhitelisted` で400）

よって**必ずapi先行でデプロイ**すること（[unit-pcuuid-readonly-plan.md](./unit-pcuuid-readonly-plan.md) は「フィールド削除」のケースでweb先行だったが、今回は逆）。

---

## 2. バックエンド実装（apps/api）

### 2-1. `apps/api/src/admin/units/dto/update-unit.dto.ts`
現状は以下（`IsIn` は既にimport済み）:
```ts
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsIn } from 'class-validator';

export class UpdateUnitDto {
  @ApiPropertyOptional({ description: '所属拠点ID' })
  @IsOptional()
  @IsString()
  siteId?: string | null;

  @ApiPropertyOptional({ description: '筐体名' })
  @IsOptional()
  @IsString()
  unitName?: string;

  @ApiPropertyOptional({ description: '接続モード', enum: ['online', 'offline'] })
  @IsOptional()
  @IsIn(['online', 'offline'])
  connectionMode?: string;

  @ApiPropertyOptional({ description: '備考' })
  @IsOptional()
  @IsString()
  note?: string;
}
```
`connectionMode` と同じ形式で `status` を追加する（`note` ブロックの前後どちらでもよい）:
```ts
@ApiPropertyOptional({ description: 'ステータス', enum: ['normal', 'maintenance'] })
@IsOptional()
@IsIn(['normal', 'maintenance'], {
  message: 'ステータスはnormal、maintenanceのいずれかを指定してください',
})
status?: string;
```

### 2-2. `apps/api/src/admin/units/units.service.ts` の `update()`
`data:{...}`（[units.service.ts:146-153](../../apps/api/src/admin/units/units.service.ts#L146)）に以下を追加:
```ts
const updated = await this.prisma.unit.update({
  where: { unitId },
  data: {
    siteId: dto.siteId,
    unitName: dto.unitName,
    connectionMode: dto.connectionMode,
    status: dto.status,                                  // ← 追加
    ...(dto.status === 'normal' ? { alertMessage: null } : {}),  // ← 追加
  },
});
```
既存のsiteId競合判定ロジック（135-137行目の `ConflictException`、143-144行目の `isInitialAssignment`）には触れない。`dto.status` が `undefined`（未指定）の場合、Prismaは当該カラムを更新しない（`unitName`/`connectionMode` と同じ挙動）。

**`alertMessage` の位置づけとクリア仕様（レビュー指摘#6・第2回レビューP2への対応）**: `alertMessage` は「最後に発生した重大アラートの**未確認メッセージ**」と定義する。`sendAlert` がerror/critical時にセットし（[device.service.ts:178-186](../../apps/api/src/device/device.service.ts#L178)）、**heartbeatでは消えない**（既存挙動のまま変更しない。§0-2の経路で `status` が自動的に `normal` へ戻っても `alertMessage` は表示され続ける）。したがって詳細画面・監視画面で「正常」バッジと赤いアラート文言が併存する状態は、**「未確認の警告が残っている」ことを示す意図的な表示**であり不具合ではない。クリアされるのは**管理画面から明示的に `status:'normal'` を設定したときのみ**で、これは管理者による「確認（acknowledge）」操作を意味する（`maintenance` への変更時はクリアしない＝メンテナンス理由の参考情報として残す）。`deviceAlert` テーブルの履歴自体は削除されないので、アラートの記録は失われない。

### 2-3. `apps/api/src/device/device.service.ts` の `sendHeartbeat()`
[device.service.ts:149-163](../../apps/api/src/device/device.service.ts#L149) を以下のように変更:
```ts
async sendHeartbeat(device: UnitWithSite, dto: HeartbeatDto) {
  const sentAt = new Date(dto.sentAt);

  // 書き込み時点でmaintenance（またはdeleted）でない行に限り、statusとlastSeenAtを同時更新する。
  // 条件評価と書き込みが単一のUPDATE文としてDB側で原子的に行われることが要点（後述の設計の要点参照）
  const overwritten = await this.prisma.unit.updateMany({
    where: { unitId: device.unitId, status: { notIn: ['maintenance', 'deleted'] } },
    data: { status: dto.status, lastSeenAt: sentAt },
  });

  if (overwritten.count === 0) {
    // 書き込み時点でmaintenance（またはdeleted）だった → statusには一切触れずlastSeenAtのみ更新
    await this.prisma.unit.updateMany({
      where: { unitId: device.unitId },
      data: { lastSeenAt: sentAt },
    });
  }

  return {
    received: true,
    siteId: device.siteId ?? null,
    siteName: device.site?.siteName ?? null,
  };
}
```

**設計の要点（レビュー指摘#2および第2回レビューP1への対応。実装時に構成を変えないこと）**:
- **不変条件**: statusを書き込むDB操作は「`status` が `maintenance` でないことをWHERE句に含む単一のUPDATE文」の1つだけ。フォールバックは `lastSeenAt` にしか触れない。条件評価と書き込みはDB（Postgres）側で1つの文として原子的に行われ、判定と更新が別々の非ロック操作に分離していないため、管理画面のPATCHがどのタイミングで割り込んでも「maintenanceの上からheartbeatがstatusを書く」経路が存在しない。トランザクション・行ロック・生SQLは不要。
- **ガード取得時点の `device.status` を条件判定に使わない理由（レビュー指摘#2）**: `DeviceAuthGuard` はリクエスト入口でDBから取得するが（[device-auth.guard.ts:22-27](../../apps/api/src/common/guards/device-auth.guard.ts#L22)）、書き込み時点の最新値とは限らない。入口でnormalを読んだ後に管理APIがmaintenanceを設定すると、古い値による判定はそれを上書きしてしまう。
- **旧下書きの構成に戻さないこと（第2回レビューP1）**: 旧下書きは「maintenance行の `lastSeenAt` のみ更新（count判定）→ count=0 なら status込みのフォールバック `update`」という構成だったが、**フォールバック側がstatusを書き込む**ため、count判定とフォールバック実行の間に管理APIが `maintenance` を設定すると非maintenance値で上書きされる競合窓が残っていた。この事故はmaintenanceの消失そのものであり、管理者が再設定するまで戻らない（旧下書きの「heartbeat1回分の上書きが早まる程度」という影響評価は誤りだった）。
- 逆方向の競合（1つ目の `updateMany` がstatusを書いた直後に管理APIが `maintenance` を設定）は、後から書いた管理API側の値がそのまま残るだけで無害。
- `dto.status === 'maintenance'` の特別分岐は不要になった: DBが非maintenanceなら1つ目のUPDATEで `maintenance` が書かれ（筐体アプリの自己申告は従来通り反映）、DBが既にmaintenanceならフォールバックで `lastSeenAt` のみ更新される（結果は従来と同じ）。
- WHERE句の `notIn` に `deleted` も含める理由: 論理削除（`remove()`）とheartbeatが競合した極小の窓で `deleted` が `dto.status` で上書きされ、削除済み筐体が復活し得る既存の穴を条件1語で合わせて塞ぐ。`DeviceAuthGuard` が入口で `deleted` を401にする（[device-auth.guard.ts:29](../../apps/api/src/common/guards/device-auth.guard.ts#L29)）ため通常は到達しないが、入口チェックと書き込みの間に削除が走るケースの保険。
- `lastSeenAt` は**メンテナンス中でも毎回更新する**（「最終確認日時」の意味を保つため。ステータスの上書きだけを止める）。

### 2-4. `sendAlert()` は変更しない（重要）
[device.service.ts:166-195](../../apps/api/src/device/device.service.ts#L166) はそのまま。理由: メンテナンス中でも実際の重大アラート（error/critical）は `status:'warning'` へ切り替わるべき、というユーザー判断（§0-1参照）。**誤って2-3と同じガードをここに追加しないこと**（それをやるとメンテナンス中に重大アラートが握りつぶされ、ユーザーが選んだ方針と逆になる）。

---

## 3. フロント実装（apps/web）

### 3-1. `apps/web/src/lib/api-client.ts`
`updateUnit` の型に `status` を追加（[api-client.ts:271-272](../../apps/web/src/lib/api-client.ts#L271)）:
```ts
updateUnit: (unitId: string, data: Partial<{ siteId: string; unitName: string; connectionMode: string; status: string }>) =>
  request<any>(`/admin/units/${unitId}`, { method: "PATCH", body: JSON.stringify(data) }),
```
`Unit` 型（[mock-data.ts:19](../../apps/web/src/lib/mock-data.ts#L19)）は既に `status: "normal" | "warning" | "stop" | "maintenance"` を持っているため変更不要。

### 3-2. `apps/web/src/components/dialogs/unit-dialog.tsx`

**⚠️ レビュー指摘#3への対応（重要）**: `status` は**トグルを実際にクリックしたときだけpayloadに含める**。理由: `unit.status` が管理画面で選ばせたい2値（`normal`/`maintenance`）以外の値（`warning`/`stop`）を取り得るため、常時payloadに含めると、それらの筐体で名前だけ変更しようとしても未操作の生値（例: `"warning"`）が送られ、APIの `@IsIn(['normal','maintenance'])` に弾かれて**筐体名の変更すら400になる**（現在の下書きの欠陥）。`siteId` が「割り当てられた場合のみpayloadに含める」既存パターン（[unit-dialog.tsx:73-75](../../apps/web/src/components/dialogs/unit-dialog.tsx#L73)）と同じ「触ったものだけ送る」考え方を踏襲する。

- state追加（[unit-dialog.tsx:39](../../apps/web/src/components/dialogs/unit-dialog.tsx#L39)付近）:
```ts
const [status, setStatus] = useState("normal")
const [statusTouched, setStatusTouched] = useState(false)
```
- `useEffect` 内（[:45](../../apps/web/src/components/dialogs/unit-dialog.tsx#L45)付近）に追加:
```ts
setStatus(unit?.status ?? "normal")
setStatusTouched(false)
```
  （`unit.status` の生値をそのまま入れる。`warning`/`stop` の場合はどちらのBadgeとも一致せず非ハイライトになる＝§3-3の仕様通り。送信されるのは `statusTouched` が真のとき＝「正常」「保守中」いずれかをクリックした後だけなので、生値 `warning`/`stop` が誤送信されることはない。**注意: `=== "maintenance" ? "maintenance" : "normal"` のような正規化を入れないこと**。正規化すると `warning`/`stop` の筐体で「正常」Badgeが初期ハイライトされてしまい、§3-3・§4の「どちらも非ハイライト」仕様と矛盾する。）
- 「接続モード」ブロック（[:219-233](../../apps/web/src/components/dialogs/unit-dialog.tsx#L219)）の直後に、**編集モードのみ**（`isEdit` が真のときのみ）同じBadgeトグルの見た目で追加:
```tsx
{isEdit && (
  <div className="space-y-2">
    <Label>ステータス</Label>
    <div className="flex gap-2">
      {["normal", "maintenance"].map((s) => (
        <Badge
          key={s}
          variant={status === s ? "default" : "outline"}
          className="cursor-pointer px-4 py-1.5"
          onClick={() => { setStatus(s); setStatusTouched(true) }}
        >
          {s === "normal" ? "正常" : "保守中"}
        </Badge>
      ))}
    </div>
    {unit?.alertMessage && (
      <p className="text-xs text-muted-foreground">
        ※「正常」を選択して更新すると、表示中の警告メッセージを確認済みとしてクリアします。
      </p>
    )}
  </div>
)}
```
  - 補足文（`unit?.alertMessage` があるときのみ表示）は第3回レビューの提案による: `status` が `normal` で未確認の `alertMessage` が残っている筐体では「正常」Badgeが選択済みに見えるため、確認済みにするには**選択済みに見えるBadgeをもう一度クリックしてから更新する**という非自明な操作が必要になる。この操作を補足文で案内する（選択済みBadgeの再クリックでも `onClick` は発火し `statusTouched=true` になるので、挙動自体は §3-2 の仕組みのままで動く）。
  - ラベルは「保守中」を使う（「メンテナンス中」ではない）。理由: 一覧・詳細画面の既存バッジラベル `statusLabels.maintenance.label` が既に `"保守中"`（[mock-data.ts:180](../../apps/web/src/lib/mock-data.ts#L180)）であり、同じ状態を指す表記を画面内で揺らさないため既存表記に合わせる。
  - **新規作成モーダルには追加しない**（`isEdit` が偽のときは表示しない。新規筐体は常にDBデフォルトの `normal` で作成される）。
  - 現在の `unit.status` が `warning`/`stop` のときは、開いた直後はどちらのBadgeもハイライトされない（`status` 初期値に生値がそのまま入り、`"normal"`/`"maintenance"` のどちらとも一致しないため。かつ `statusTouched=false` なので未送信）。
- `saveUnit()` の編集時payload（[:69-72](../../apps/web/src/components/dialogs/unit-dialog.tsx#L69)）に `status` を**条件付きで**追加:
```ts
const payload: Partial<{ siteId: string; unitName: string; connectionMode: string; status: string }> = {
  unitName,
  connectionMode: connectionMode as "online" | "offline",
}
if (statusTouched) {
  payload.status = status as "normal" | "maintenance"
}
if (!unit?.siteId && siteId) {
  payload.siteId = siteId
}
```

### 3-3. 想定される既存状態との整合（仕様として明記）
現在の `unit.status` が `warning` または `stop`（＝筐体側から報告された値）のまま編集モーダルを開いた場合、トグルはどちらもハイライトされない。この状態で「正常」Badgeをクリックして（＝`statusTouched=true`にして）更新すると、`warning`/`stop` から `normal` へ明示的に戻すことになる（管理者が手動で警告をクリアする手段としても機能する。§2-2の `alertMessage` クリアと合わせて一貫した「正常化」操作になる。意図的な仕様であり、追加のガードは不要）。トグルに触れず他項目だけ変更した場合は、`status`（および`alertMessage`）は一切変化しない。

### 3-4. 表示側（変更不要・確認のみ）
以下は `unit.status` をそのまま表示しているため、書き込み経路さえ通れば無改修で動く:
- 詳細画面バッジ: [units/[unitId]/page.tsx:146,160](<../../apps/web/src/app/(dashboard)/units/[unitId]/page.tsx#L146>)
- 一覧画面バッジ: [units/page.tsx:191-192](<../../apps/web/src/app/(dashboard)/units/page.tsx#L191>)（集計カードは既存の `statusCounts` をそのまま使用、無改修）
- 拠点詳細画面バッジ: [sites/[siteId]/page.tsx:213-214](<../../apps/web/src/app/(dashboard)/sites/[siteId]/page.tsx#L213>)
- 監視画面: [monitoring/page.tsx:161-162](<../../apps/web/src/app/(dashboard)/monitoring/page.tsx#L161>)

---

## 4. テスト観点

### API（apps/api）

#### `units.service.spec.ts`（管理画面からの更新）
**注意（レビュー指摘#4への対応）**: このファイルは `UnitsService` をPrismaモックで直接呼ぶユニットテストであり、グローバルの `ValidationPipe`（`@IsIn` 等）は経由しない（本プロジェクトに `*.e2e-spec.ts` は存在せず、`UpdateLicenseDto` の `@IsIn` も同様に専用の検証テストを持たない＝既存の踏襲）。よって**400が返ることをここで検証しようとしない**。ここでは「サービスがdtoの値をそのままPrismaに渡す／渡さない」というサービス自身の責務だけを検証する。
- `update(unitId, { status: 'maintenance' }, actorId)` → Prismaの `unit.update` が `data.status:'maintenance'` で呼ばれること
- `update(unitId, { status: 'normal' }, actorId)` → `data.status:'normal'` **かつ** `data.alertMessage:null` で呼ばれること（§2-2のalertMessageクリア）
- `update(unitId, { status: 'maintenance' }, actorId)` → `data` に `alertMessage` キーが含まれないこと（`normal` 以外ではクリアしない）
- `status` 未指定で `unitName` のみ更新 → `data.status` が `undefined`（＝Prismaはカラムを更新しない）であること（既存回帰）
- `@IsIn(['normal','maintenance'])` による拒否は `ValidationPipe` を経由しないサービス単体テストでは検証できないため、**DTO単体テストを新規追加する**（第2回レビューP2の推奨を採用。今回新設する管理APIの入力境界であり、既存DTOにテストが無いこととは分けて考える）。

#### `update-unit.dto.spec.ts`（新規作成: `apps/api/src/admin/units/dto/update-unit.dto.spec.ts`）
`class-transformer` の `plainToInstance` と `class-validator` の `validate` で直接検証する（e2e基盤不要・依存追加なし。両パッケージとも導入済みで、`HeartbeatDto` が既に `class-transformer` を使用している）:
```ts
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateUnitDto } from './update-unit.dto';

async function validateDto(payload: Record<string, unknown>) {
  return validate(plainToInstance(UpdateUnitDto, payload));
}
```
- `{ status: 'normal' }` / `{ status: 'maintenance' }` → エラー0件
- `{ status: 'warning' }` / `{ status: 'stop' }` / `{ status: 'deleted' }` / `{ status: '' }` → `isIn` 制約違反のエラーが返ること
- `{}`（`status` 未指定）→ エラー0件（`@IsOptional()` の確認）
- 実際のHTTP 400（`ValidationPipe` 経由）は手動確認（§5の受け入れ、またはcurlで `PATCH /admin/units/:id` に `{"status":"warning"}` を送信）で補完する。

#### `device.service.spec.ts`（heartbeat・alert）
- DBが `maintenance` のケース（1つ目の `updateMany` が `count:0` を返すモックで表現）
  - `sendHeartbeat(device, { status: 'normal', sentAt })` → 1つ目の `updateMany` が `where:{unitId, status:{notIn:['maintenance','deleted']}}, data:{status:'normal', lastSeenAt}` で呼ばれ、続いて2つ目の `updateMany` が `where:{unitId}` かつ **`data` に `status` キーを含まず** `{lastSeenAt}` のみで呼ばれること（＝statusを書く呼び出しが一切発生しない。§2-3の不変条件の担保として最重要）
  - `sendHeartbeat(device, { status: 'maintenance', sentAt })` → 同上（maintenanceの自己申告でも分岐は同じ。フォールバックは `lastSeenAt` のみ）
- DBが非maintenanceのケース（1つ目の `updateMany` が `count:1` を返すモック）
  - `sendHeartbeat(device, { status: 'warning', sentAt })` → 1つ目の `updateMany` が `data:{status:'warning', lastSeenAt}` で呼ばれ、**2つ目の `updateMany` は呼ばれない**こと（従来通りの上書き・回帰確認）
  - `sendHeartbeat(device, { status: 'maintenance', sentAt })` → 1つ目の `updateMany` が `data:{status:'maintenance', lastSeenAt}` で呼ばれ、2つ目は呼ばれないこと（**筐体アプリ自身によるmaintenance自己申告が従来通り反映される仕様の直接保証**。第3回レビューの提案により追加）
- `sendAlert` の回帰確認（前提: 対象unitの `status` が `'maintenance'`）
  - `sendAlert(device, { level: 'critical', ... })` → 従来通り `status` が `'warning'` に上書きされること（**sendAlertは変更していないことの回帰確認**。§2-4で意図的に変更しない、と定めた挙動を担保する）

### web（apps/web）
- 編集モーダルに「ステータス」トグル（正常／保守中）が表示され、現在の `unit.status` に応じてハイライトされること（`warning`/`stop` のときはどちらも非ハイライト）
- `alertMessage` が残っている筐体で編集モーダルを開くと、ステータストグルの下に「確認済みクリア」の補足文が表示されること（`alertMessage` が `null` の筐体では表示されないこと）
- 新規作成モーダルには表示されないこと
- 「保守中」に切り替えて更新 → 詳細画面・一覧画面のバッジが「保守中」に変わること
- 「正常」に戻して更新 → バッジが「正常」に戻り、かつ古いアラート文言（表示されていた場合）が消えること
- **トグルに一切触れずに筐体名だけ変更して更新 → 400にならず成功すること**（`status`が`warning`/`stop`の筐体で特に確認。レビュー指摘#3の回帰確認として最重要）
- ビルド: `apps/web` のbuildと `apps/api` のbuild(`tsc`)が通ること

---

## 5. デプロイ・注意

- **api→webの順**（§1-4参照。フィールド追加のため前回のPC UUID対応と逆順）。
- スキーマ変更・マイグレーション無し。
- デプロイは網接許可モードで。デプロイ前に `describe-services` で稼働中リビジョンを確認。
- 受け入れ: `/api/health`=200・`/login`=200、編集モーダルで保守中⇄正常の切り替えが一覧・詳細双方のバッジに反映される。メンテナンス中の筐体に対する通常heartbeat（`status:'normal'` 送信を想定）でステータスが保守中のまま維持されること（実機確認が難しい場合はAPIテスト＋手動curlでの代替可）。
- コミット・本番反映はClaudeが担当。CodeXは実装と動作確認に専念してよい。

---

## 6. スコープ外（今回やらない）

- 新しいDBカラム（例: `maintenanceMode` フラグ）の追加、`status` とは独立した「導出表示」方式（ユーザー判断により不採用。§0-1参照）。
- `sendAlert` の変更（メンテナンス中でも重大アラートは `status:'warning'` へ切り替わる、既存挙動を維持）。
- 新規作成モーダルへのステータス項目追加（常に `normal` で作成される既存挙動を維持）。
- 管理画面から `warning`/`stop`/`deleted` を直接設定する機能（正常／メンテナンス中の2値のみ）。
- 一覧画面でのインライン一括ステータス変更UI（詳細画面の編集モーダルのみ）。
- `lastSeenAt` に基づくオンライン/オフライン自動判定ロジックの新設（現状通り存在しない。今回も対象外）。
- メンテナンス中による筐体側の動作変化（コンテンツ配信停止・ライセンスチェック結果への影響等）。表示上のステータスのみを扱う（BUG-008のライセンス期限切れと同様、「表示のみ、動作は変えない」方針）。
- 投映アプリ（別リポジトリ）側の変更。`heartbeat` のリクエスト/レスポンス契約（フィールド構成）は変更しない。既存の `status` 申告の意味も変えない（アプリは従来通り `normal`/`warning`/`stop`/`maintenance` を送ってよい。挙動が変わるのは「サーバー側がmaintenance中にそれをどう扱うか」のみ）。
- `packages/shared` の `UnitStatus`/`ConnectionMode` enumの活用・統一（現状APIもフロントもこれらをimportせず個別にハードコードしている。今回のタスクでは触れない。将来的な技術的負債として認識に留める）。
- Badgeトグルのキーボード操作・aria対応（レビュー指摘#7）。新設する「ステータス」トグルは既存の「接続モード」トグル（[unit-dialog.tsx:219-233](../../apps/web/src/components/dialogs/unit-dialog.tsx#L219)）と全く同じ `<Badge onClick>` パターンを踏襲するため、同じアクセシビリティ上の制約（キーボード操作不可）を引き継ぐ。これは新規の欠陥ではなく既存パターンの踏襲であり、直すなら「接続モード」トグルと合わせて別タスクで行う（新設分だけ直すと2つのトグルの挙動が食い違うため）。

---

## 7. 完了報告に含めること（CodeX → Claude）

1. 変更ファイル一覧（想定8ファイル: `update-unit.dto.ts` / `units.service.ts` / `device.service.ts` / `unit-dialog.tsx` / `api-client.ts` / `units.service.spec.ts` / `device.service.spec.ts` / `update-unit.dto.spec.ts`（新規））と各変更概要。
2. §4のテスト結果（`units.service.spec.ts`・`device.service.spec.ts` の追加ケース含む）。
3. §3の手動確認結果（編集モーダルのトグル表示・保守中⇄正常の切り替えが一覧/詳細に反映）。
4. build結果（web / api）。
5. スコープ外不可侵の確認（§6の各項目に触れていないこと、特に `sendAlert` と `packages/shared`）。
