import { LayoutDashboard, MapPin, Film } from "lucide-react"
import {
  GuideCallout,
  GuideChapter,
  GuideList,
  GuideSteps,
  GuideTask,
  StatusBadge as S,
  StatusLegend,
  UiButton as B,
  statusItem,
} from "./guide-parts"

export function DashboardChapter() {
  return (
    <GuideChapter
      id="dashboard"
      title="ダッシュボード"
      icon={LayoutDashboard}
      lead="ログイン直後に表示される画面です。システム全体の状態をひと目で確認できます。"
    >
      <GuideTask title="画面の見方" permission="all">
        <GuideList>
          <li>
            上段の4つのカード
            <GuideList>
              <li>稼働拠点 … 稼働中の拠点数と、全拠点数です。</li>
              <li>
                稼働筐体 … <S k="normal" />の筐体数と、全筐体に対する稼働率です。
              </li>
              <li>配信コンテンツ … 登録済みのコンテンツ数です。</li>
              <li>
                アラート … <S k="warning" />になっている筐体の台数です。1台以上あるとカードの下に赤い線が表示されます。
              </li>
            </GuideList>
          </li>
          <li>最近のアラート … 新しい順に5件表示します。見出しの「最近のアラート」を押すとアラート画面へ移動します。</li>
          <li>直近7日間の利用状況 … 7日間の総利用回数と、拠点ごとの利用回数を棒グラフで表示します。</li>
        </GuideList>
      </GuideTask>
    </GuideChapter>
  )
}

export function SitesChapter() {
  return (
    <GuideChapter
      id="sites"
      title="拠点管理"
      icon={MapPin}
      lead="筐体を設置する拠点（店舗・施設）を登録・管理します。"
    >
      <GuideTask title="拠点を探す・詳しく見る" permission="all">
        <GuideSteps>
          <p>サイドバーの「拠点管理」を開きます。</p>
          <p>検索欄に拠点名または拠点IDを入力し、Enterキーを押すと絞り込めます。</p>
          <p>拠点IDを押すと拠点詳細画面が開き、住所・電話番号・備考と、配下の筐体の一覧を確認できます。</p>
        </GuideSteps>
      </GuideTask>
      <GuideTask title="拠点を追加する" permission="editor">
        <GuideSteps>
          <p>
            拠点管理画面の<B>拠点を追加</B>を押します。
          </p>
          <p>拠点名（必須）、住所・電話番号・備考（任意）を入力します。</p>
          <p>
            <B>追加する</B>を押すと登録されます。拠点IDは自動で採番されます。
          </p>
        </GuideSteps>
      </GuideTask>
      <GuideTask title="拠点を編集・削除する" permission="editor">
        <GuideSteps>
          <p>
            一覧の行の<B>編集</B>、または拠点詳細画面の<B>編集</B>を押します。
          </p>
          <p>
            内容を変更して<B>更新する</B>を押します。
          </p>
          <p>
            削除する場合は<B>削除</B>を押し、確認画面で<B>削除する</B>を押します。
          </p>
        </GuideSteps>
        <GuideCallout tone="warning" title="削除は元に戻せません">
          削除した拠点は画面から復元できません。拠点を削除しても、配下の筐体は自動では削除されません。先に配下の筐体を確認してください。
        </GuideCallout>
      </GuideTask>
      <GuideCallout tone="info">
        拠点の<S k="active" />などのステータスは表示のみで、管理画面からは変更しません。
      </GuideCallout>
    </GuideChapter>
  )
}

export function ContentsChapter() {
  return (
    <GuideChapter
      id="contents"
      title="コンテンツ管理"
      icon={Film}
      lead="筐体で再生する動画を登録し、どの拠点に配信するかを設定します。"
    >
      <StatusLegend
        items={[
          statusItem("general", "すべての拠点の筐体に配信します。"),
          statusItem("limited", "選んだ拠点の筐体にだけ配信します。"),
        ]}
      />
      <StatusLegend
        items={[
          statusItem("none", "動画ファイルがまだありません。"),
          statusItem("uploading", "アップロードの途中です。"),
          statusItem("ready", "筐体へ配信できる状態です。"),
          statusItem("failed", "アップロードに失敗しました。もう一度アップロードしてください。"),
        ]}
      />
      <GuideTask title="コンテンツを登録して配信する" permission="editor">
        <GuideSteps>
          <p>
            コンテンツ管理画面の<B>コンテンツを追加</B>を押します。
          </p>
          <p>コンテンツ名・言語・配信区分・状態カテゴリを選びます。限定配信の場合は、配信先の拠点にチェックを入れます（1つ以上必須）。</p>
          <p>
            登録後、コンテンツ名を押して詳細画面を開き、<B>動画ファイルをアップロード</B>から MP4 または MOV ファイルを選びます。
          </p>
          <p>
            「ファイル情報」欄の状態が<S k="ready" />になれば完了です。進捗の100%は転送が終わったことを示すだけで、その後の完了処理が終わると<S k="ready" />に変わります。
          </p>
        </GuideSteps>
        <GuideCallout tone="info">
          筐体に配信されるのは<S k="ready" />のコンテンツだけです。登録しただけ（<S k="none" />）では配信されません。
        </GuideCallout>
        <GuideCallout tone="info" title="サムネイルは自動で作られます">
          動画をアップロードすると、動画の画面からサムネイル画像が自動で作られます。サムネイルのエラーが表示されても、状態が<S k="ready" />なら動画は配信できます。その場合は<B>画像を選択</B>からサムネイル画像を設定してください。
        </GuideCallout>
      </GuideTask>
      <GuideTask title="配信先の拠点を変更する" permission="editor">
        <GuideSteps>
          <p>
            コンテンツ詳細画面の「配信対象拠点」欄の<B>配信先を編集</B>を押します。
          </p>
          <p>
            配信したい拠点にチェックを入れ、<B>保存する</B>を押します。
          </p>
        </GuideSteps>
        <p>
          <S k="general" />のコンテンツは、配信先の設定に関係なくすべての拠点に配信されます。
        </p>
      </GuideTask>
      <GuideTask title="サムネイルを差し替える・削除する" permission="editor">
        <GuideSteps>
          <p>
            コンテンツ詳細画面の<B>画像を選択</B>から JPEG・PNG・WebP の画像を選ぶと差し替わります。
          </p>
          <p>
            <B>サムネイル削除</B>で削除できます。
          </p>
        </GuideSteps>
      </GuideTask>
    </GuideChapter>
  )
}
