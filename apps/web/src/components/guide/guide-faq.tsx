import { MessageCircleQuestion } from "lucide-react"
import { GuideChapter, LevelBadge as L, StatusBadge as S, UiButton as B } from "./guide-parts"

function Faq({ q, children }: { q: React.ReactNode; children: React.ReactNode }) {
  return (
    <details className="rounded-lg border p-4">
      <summary className="cursor-pointer font-medium">Q. {q}</summary>
      <div className="mt-3 space-y-2 text-sm leading-7">{children}</div>
    </details>
  )
}

const LIST = "list-disc space-y-2 pl-5"

export function FaqChapter() {
  return (
    <GuideChapter id="faq" title="よくある質問" icon={MessageCircleQuestion} lead="困ったときはここを確認してください。">
      <Faq q="「筐体を追加」や「編集」のボタンが見当たりません。">
        <p>閲覧者のロールでは、登録・編集・削除のボタンは表示されません。操作が必要な場合はマスターに権限の変更を依頼してください。</p>
      </Faq>
      <Faq q="筐体の所属拠点を間違えて登録してしまいました。">
        <p>所属拠点はあとから変更できません。次の手順で登録し直してください。</p>
        <p>(1) 必要なログファイルを筐体詳細画面からダウンロードしておきます。</p>
        <p>(2) 誤った筐体を削除します。削除した筐体のログとアラート履歴は管理画面から見られなくなり、その筐体端末は古いトークンでは通信できなくなります。</p>
        <p>(3) 正しい拠点で筐体を登録します。新しい筐体IDと新しいデバイストークンが発行されます。</p>
        <p>(4) 新しいデバイストークンを筐体端末に設定します。</p>
        <p>(5) 新しい筐体の「最終通信」が更新されることを確認します。</p>
      </Faq>
      <Faq q="デバイストークンを控え忘れました。">
        <p>トークンは再表示できません。Q2 と同じ手順で、筐体を削除して登録し直してください。</p>
      </Faq>
      <Faq q={<>対応が終わったのに筐体が<S k="warning" />のままです。</>}>
        <p>
          <S k="warning" />は自動では戻りません。筐体の<B>編集</B>で<S k="normal" />を選び、<B>更新する</B>を押してください。
        </p>
      </Faq>
      <Faq q={<><S k="maintenance" />にしたのに<S k="warning" />になりました。</>}>
        <p>
          保守中でも、筐体から<L k="error" />または<L k="critical" />のアラートが届くと<S k="warning" />に切り替わります。状況を確認し、必要に応じて再度<S k="maintenance" />に設定してください。
        </p>
      </Faq>
      <Faq q="動画を登録したのに筐体で再生されません。">
        <p>
          状態が<S k="ready" />になっているか確認してください。<S k="limited" />の場合は、その筐体の拠点が配信先に含まれているかも確認してください。
        </p>
      </Faq>
      <Faq q={<>ライセンスが<S k="expired" />と表示されています。</>}>
        <p>筐体詳細画面の「ライセンス」欄で、次のどちらかを行ってください。</p>
        <ul className={LIST}>
          <li>
            状態が「有効」で有効期限を過ぎている場合: 有効期限を新しい日付にして<B>ライセンスを保存</B>を押します。
          </li>
          <li>
            状態が「期限切れ」に設定されている場合: 状態を「有効」に変更し、有効期限も確認して<B>ライセンスを保存</B>を押します。有効期限を変えるだけでは有効になりません。
          </li>
        </ul>
      </Faq>
      <Faq q="不具合の通知メールが届きません。">
        <p>
          ユーザー管理で「不具合発生時に自動メールを送る」がオンになっているか、マスターに確認を依頼してください。通知は<L k="error" /><L k="critical" />のアラートで送られます。同じ筐体で続けて不具合が起きた場合、一定時間（標準60分）は通知が重ねて送られません。
        </p>
      </Faq>
      <Faq q="一定時間たつとログイン画面に戻されます。">
        <p>長時間操作しなかった場合などに、安全のためログインが切れることがあります。もう一度ログインしてください。</p>
      </Faq>
    </GuideChapter>
  )
}
