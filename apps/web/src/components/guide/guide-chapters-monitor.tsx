import { Activity, AlertTriangle, BarChart3, LogIn, Users } from "lucide-react"
import {
  GuideCallout,
  GuideChapter,
  GuideList,
  GuideSteps,
  GuideTask,
  LevelBadge as L,
  StatusBadge as S,
  StatusLegend,
  UiButton as B,
  levelItem,
} from "./guide-parts"

export function MonitoringChapter() {
  return (
    <GuideChapter
      id="monitoring"
      title="稼働状況"
      icon={Activity}
      lead="筐体の稼働状況を拠点ごとにまとめて確認できます。"
    >
      <GuideTask title="画面の見方" permission="all">
        <GuideList>
          <li>
            上段のカードで、接続モードがオンライン／オフラインの台数と、<S k="warning" />の台数を確認できます。オンライン／オフラインは筐体に設定した接続モードで、実際に通信できているかは表しません。
          </li>
          <li>
            拠点ごとのカードに、その拠点の筐体と状態が並びます。<S k="stopped" />の拠点はカードに表示されません。
          </li>
          <li>
            「最終通信」は、筐体から最後に通信があってからの経過時間です（例: 5分前）。通信できているかはここで確認してください。長時間更新されていない筐体は、電源やネットワークを確認してください。
          </li>
          <li>この画面に表示されるのは、筐体・拠点ともに最大100件までです。それより多い場合は、筐体管理画面で確認してください。</li>
          <li>警告メッセージがある筐体は、赤い文字でメッセージが表示されます。</li>
        </GuideList>
      </GuideTask>
      <GuideCallout tone="info">最新の状態を見るには、ブラウザの再読み込みを行ってください。</GuideCallout>
    </GuideChapter>
  )
}

export function AlertsChapter() {
  return (
    <GuideChapter
      id="alerts"
      title="アラート"
      icon={AlertTriangle}
      lead="筐体から報告されたエラーや警告の履歴を確認できます。"
    >
      <StatusLegend
        items={[
          levelItem("critical", "重大な障害です。すぐに確認してください。"),
          levelItem("error", "エラーです。確認と対応が必要です。"),
          levelItem("warning", "注意が必要な状態です。"),
          levelItem("info", "お知らせです。"),
        ]}
      />
      <GuideTask title="アラートを確認する" permission="all">
        <GuideSteps>
          <p>サイドバーの「アラート」を開きます。上段で重要度ごとの件数を確認できます。</p>
          <p>検索欄にアラート種別・内容・筐体名を入力すると絞り込めます。</p>
          <p>アラートの下にある筐体名を押すと、その筐体の詳細画面へ移動します。</p>
        </GuideSteps>
        <GuideList>
          <li>
            <L k="error" /><L k="critical" />のアラートが届くと、その筐体は<S k="warning" />になり、通知をオンにしているユーザーにメールが送られます（「ユーザー管理」参照）。
          </li>
        </GuideList>
        <GuideCallout tone="info">
          アラートの一覧は履歴です。対応が済んだら、筐体の編集画面でステータスを<S k="normal" />に戻してください。
        </GuideCallout>
      </GuideTask>
    </GuideChapter>
  )
}

export function AnalyticsChapter() {
  return (
    <GuideChapter
      id="analytics"
      title="利用統計"
      icon={BarChart3}
      lead="筐体の利用回数をグラフで確認できます。"
    >
      <GuideTask title="画面の見方" permission="all">
        <GuideList>
          <li>上段の3つのカード … 14日間の総利用回数、直近7日間の利用回数、7日間の1日あたり平均です。</li>
          <li>日別利用回数 … 直近14日間の1日ごとの利用回数です。</li>
          <li>拠点別利用状況 … 直近7日間の拠点ごとの利用回数を、多い順に並べています。</li>
        </GuideList>
      </GuideTask>
    </GuideChapter>
  )
}

export function UsersChapter() {
  return (
    <GuideChapter
      id="users"
      title="ユーザー管理"
      icon={Users}
      lead="管理コンソールにログインできるユーザーを管理します。この画面はマスターだけが使えます。"
    >
      <GuideTask title="ユーザーを追加する" permission="master">
        <GuideSteps>
          <p>
            サイドバーの「ユーザー管理」を開き、<B>ユーザーを追加</B>を押します。
          </p>
          <p>メールアドレス・名前・ロール・初期パスワードを入力します。</p>
          <p>
            <B>保存する</B>を押します。メールアドレスと初期パスワードを本人に伝えてください。
          </p>
        </GuideSteps>
        <GuideList>
          <li>パスワードは12文字以上で、英大文字・英小文字・数字・記号のうち3種類以上を含めてください。</li>
        </GuideList>
      </GuideTask>
      <GuideTask title="不具合発生時のメール通知をオン／オフにする" permission="master">
        <GuideSteps>
          <p>
            対象ユーザーの<B>編集</B>を押します。
          </p>
          <p>「不具合発生時に自動メールを送る」にチェックを入れる（オン）か、外します（オフ）。</p>
          <p>
            <B>保存する</B>を押します。
          </p>
        </GuideSteps>
        <GuideList>
          <li>
            オンにしたユーザーには、筐体から<L k="error" /><L k="critical" />のアラートが届いたときにメールが送られます。
          </li>
        </GuideList>
      </GuideTask>
      <GuideTask title="パスワードをリセットする" permission="master">
        <GuideSteps>
          <p>
            対象ユーザーの<B>PWリセット</B>を押します。
          </p>
          <p>
            新しいパスワードを入力し、<B>更新する</B>を押します。
          </p>
        </GuideSteps>
      </GuideTask>
      <GuideTask title="ユーザーを無効化・有効化する" permission="master">
        <GuideSteps>
          <p>
            対象ユーザーの<B>無効化</B>を押すと、そのユーザーはログインできなくなります。
          </p>
          <p>
            戻すときは<B>有効化</B>を押します。
          </p>
        </GuideSteps>
        <GuideCallout tone="warning">
          自分自身の無効化やロールの降格はできません。また、有効なマスターが1人だけの場合、そのマスターは無効化・降格できません。
        </GuideCallout>
      </GuideTask>
    </GuideChapter>
  )
}

export function AccountChapter() {
  return (
    <GuideChapter
      id="account"
      title="ログイン・アカウント"
      icon={LogIn}
      lead="ログイン・ログアウトについて説明します。"
    >
      <GuideTask title="ログイン・ログアウト" permission="all">
        <GuideSteps>
          <p>ログイン画面でメールアドレスとパスワードを入力してログインします。</p>
          <p>ログアウトは、画面右上の名前を押して「ログアウト」を選ぶか、サイドバー下の「ログアウト」を押します。</p>
        </GuideSteps>
        <GuideCallout tone="info">
          パスワードを忘れた場合は、マスター権限のユーザーにパスワードのリセットを依頼してください。自分でパスワードを変更する画面はありません。
        </GuideCallout>
      </GuideTask>
    </GuideChapter>
  )
}
