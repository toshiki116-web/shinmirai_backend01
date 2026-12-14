import { Box } from "lucide-react"
import {
  GuideCallout,
  GuideChapter,
  GuideList,
  GuideSteps,
  GuideTask,
  LevelBadge as L,
  StatusBadge as S,
  UiButton as B,
} from "./guide-parts"

export function UnitsChapter() {
  return (
    <GuideChapter
      id="units"
      title="筐体管理"
      icon={Box}
      lead="拠点に設置する筐体を登録し、状態・ライセンス・ログを管理します。"
    >
      <GuideTask title="筐体の一覧を見る" permission="all">
        <GuideList>
          <li>
            上段のカードで<S k="normal" /><S k="warning" /><S k="stop" /><S k="maintenance" />の台数を確認できます（全筐体の合計です）。
          </li>
          <li>検索欄に筐体ID・筐体名・PC UUID を入力すると絞り込めます。</li>
          <li>
            20台を超えると一覧の下に<B>前へ</B><B>次へ</B>が表示されます。
          </li>
          <li>
            接続欄の Wi‑Fi アイコンは、筐体に設定した接続モード（色付き＝オンライン、灰色の斜線入り＝オフライン）を表します。実際に通信できているかは表しません。
          </li>
        </GuideList>
        <GuideCallout tone="info" title="通信できているかは『最終通信』で確認">
          通信が途絶えても接続欄はオンラインのままです。筐体から通信が届いているかは「最終通信」の日時で確認してください。
        </GuideCallout>
      </GuideTask>

      <GuideTask title="筐体を登録する" permission="editor">
        <GuideSteps>
          <p>
            筐体管理画面の<B>筐体を追加</B>を押します。拠点詳細画面の「配下の筐体」にある<B>筐体を追加</B>からも登録できます（この場合、所属拠点はその拠点に固定されます）。
          </p>
          <p>所属拠点を選び、筐体名（例: 渋谷1号機）と接続モード（オンライン／オフライン）を選びます。</p>
          <p>
            <B>追加する</B>を押すと「デバイストークン」が表示されます。コピーボタンで控え、筐体端末に設定してください。
          </p>
        </GuideSteps>
        <GuideCallout tone="warning" title="デバイストークンは一度しか表示されません">
          画面を閉じると再表示できません。必ず控えてから<B>閉じる</B>を押してください。
        </GuideCallout>
        <GuideCallout tone="warning" title="所属拠点はあとから変更できません">
          一度設定した所属拠点は変更できません。登録前に拠点が正しいか確認してください。
        </GuideCallout>
        <GuideCallout tone="info">
          PC UUID は筐体端末が接続したときに自動で登録されます。管理画面からは入力・変更できません。
        </GuideCallout>
      </GuideTask>

      <GuideTask title="筐体をメンテナンス中にする／正常に戻す" permission="editor">
        <GuideSteps>
          <p>
            筐体の行の<B>編集</B>、または筐体詳細画面の<B>編集</B>を押します。
          </p>
          <p>
            「ステータス」で<S k="maintenance" />または<S k="normal" />を押して選びます。
          </p>
          <p>
            <B>更新する</B>を押します。
          </p>
        </GuideSteps>
        <GuideList>
          <li>
            <S k="maintenance" />にした筐体は、筐体から通常の通信が届いても<S k="maintenance" />のままです。ただし筐体から<L k="error" />または<L k="critical" />のアラートが届くと<S k="warning" />に切り替わります。
          </li>
          <li>
            <S k="warning" />の筐体は、原因に対応したあと<S k="normal" />を選んで更新すると<S k="normal" />に戻り、表示中の警告メッセージも消えます。
          </li>
          <li>
            <S k="maintenance" />を選んで更新した場合、ステータスは<S k="maintenance" />になりますが、表示中の警告メッセージは残ります。メッセージを消すには<S k="normal" />を選んで更新してください。
          </li>
        </GuideList>
        <GuideCallout tone="info">
          <S k="warning" /><S k="stop" />の筐体を編集画面で開いたときは、どちらのボタンも選ばれていない状態で表示されます。ステータスを変えずに筐体名だけ変更することもできます。
        </GuideCallout>
      </GuideTask>

      <GuideTask title="ライセンスを設定する" permission="editor">
        <GuideSteps>
          <p>筐体詳細画面の「ライセンス」欄で、状態（有効／期限切れ／停止／未確認）と有効期限を選びます。</p>
          <p>
            <B>ライセンスを保存</B>を押します。
          </p>
        </GuideSteps>
        <GuideList>
          <li>
            状態が「有効」のまま有効期限を過ぎると、一覧・詳細に<S k="expired" />と表示されます（保存されている状態は「有効」のままです）。
          </li>
          <li>
            筐体が動画を再生できるかは、保存されている状態が「有効」かどうかで決まります。状態を「期限切れ」「停止」「未確認」にして保存すると、筐体側ではライセンス無効として扱われます。
          </li>
        </GuideList>
      </GuideTask>

      <GuideTask title="ログファイルをダウンロードする" permission="all">
        <GuideSteps>
          <p>筐体詳細画面の「ログファイル」欄を開きます。筐体から送られたログファイルが新しい順に並びます。</p>
          <p>
            対象の行の<B>ダウンロード</B>を押します。
          </p>
        </GuideSteps>
      </GuideTask>

      <GuideTask title="筐体を削除する" permission="editor">
        <GuideSteps>
          <p>必要なログファイルがあれば、先に筐体詳細画面の「ログファイル」からダウンロードしておきます。</p>
          <p>
            筐体の行の<B>削除</B>、または筐体詳細画面の<B>削除</B>を押し、確認画面で<B>削除する</B>を押します。
          </p>
        </GuideSteps>
        <GuideCallout tone="warning" title="削除すると元に戻せません">
          削除した筐体は管理画面から復元できません。削除した筐体のログファイルとアラート履歴も、管理画面から見られなくなります。
        </GuideCallout>
        <GuideCallout tone="warning" title="削除した筐体は通信できなくなります">
          削除した筐体のデバイストークンは使えなくなり、その筐体端末は管理システムと通信できなくなります（動画の取得・状態の送信もできません）。
        </GuideCallout>
      </GuideTask>
    </GuideChapter>
  )
}
