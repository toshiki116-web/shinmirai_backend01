"use client"

import { BookOpen } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/lib/auth-context"
import {
  GuideList,
  LevelBadge as L,
  PermissionBadge,
  RoleBadge,
  StatusLegend,
  statusItem,
} from "@/components/guide/guide-parts"
import {
  ContentsChapter,
  DashboardChapter,
  SitesChapter,
} from "@/components/guide/guide-chapters-manage"
import { UnitsChapter } from "@/components/guide/guide-chapters-units"
import {
  AccountChapter,
  AlertsChapter,
  AnalyticsChapter,
  MonitoringChapter,
  UsersChapter,
} from "@/components/guide/guide-chapters-monitor"
import { FaqChapter } from "@/components/guide/guide-faq"

// 目次と各章の id の唯一の定義。HelpLink のアンカーもここの id に合わせる
const GUIDE_TOC = [
  { id: "intro", title: "はじめに" },
  { id: "dashboard", title: "ダッシュボード" },
  { id: "sites", title: "拠点管理" },
  { id: "units", title: "筐体管理" },
  { id: "contents", title: "コンテンツ管理" },
  { id: "monitoring", title: "稼働状況" },
  { id: "alerts", title: "アラート" },
  { id: "analytics", title: "利用統計" },
  { id: "users", title: "ユーザー管理" },
  { id: "account", title: "ログイン・アカウント" },
  { id: "faq", title: "よくある質問" },
] as const

function IntroChapter() {
  return (
    <section id="intro" className="scroll-mt-6">
      <h2 className="text-xl font-bold">はじめに</h2>
      <p className="mt-2 text-sm leading-7 text-muted-foreground">
        このガイドでは、シン・ミライ人間洗濯機の管理コンソールでできることと、その手順を画面ごとに説明します。各画面の見出し横にある「?」からも、その画面の説明へ移動できます。
      </p>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-semibold">用語</CardTitle>
          </CardHeader>
          <CardContent className="text-sm leading-7">
            <GuideList>
              <li>拠点 … 筐体を設置している店舗・施設です。</li>
              <li>筐体 … 拠点に設置された人間洗濯機の本体（端末PC）です。</li>
              <li>コンテンツ … 筐体で再生する動画です。</li>
            </GuideList>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-semibold">ロール（権限）</CardTitle>
          </CardHeader>
          <CardContent className="text-sm leading-7">
            <GuideList>
              <li>マスター … すべての操作ができます。ユーザー管理はマスターだけが使えます。</li>
              <li>編集者 … 拠点・筐体・コンテンツの登録や編集ができます。</li>
              <li>閲覧者 … 画面の閲覧のみできます。登録・編集・削除のボタンは表示されません。</li>
              <li>
                補足: 手順の右上に<PermissionBadge permission="editor" /><PermissionBadge permission="master" />と書かれた操作は、その権限が必要です。
              </li>
            </GuideList>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-semibold">筐体ステータスの見方</CardTitle>
          </CardHeader>
          <CardContent>
            <StatusLegend
              items={[
                statusItem("normal", "問題なく稼働しています。"),
                statusItem(
                  "warning",
                  <>
                    筐体から<L k="error" />または<L k="critical" />のアラートが届いた状態です。管理者が編集画面で「正常」を選んで保存するまで、この表示が続きます。
                  </>
                ),
                statusItem("stop", "筐体が停止しています。"),
                statusItem("maintenance", "管理者がメンテナンス中に設定した筐体です。"),
              ]}
            />
          </CardContent>
        </Card>
      </div>
    </section>
  )
}

export default function GuidePage() {
  const { admin } = useAuth()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <BookOpen className="h-6 w-6" />
          操作ガイド
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          シン・ミライ管理コンソールの使い方をまとめています
        </p>
        <p className="mt-2 flex items-center gap-2 text-sm">
          あなたのロール: <RoleBadge role={admin?.role} />
        </p>
      </div>

      <div className="grid gap-8 lg:grid-cols-[200px_1fr]">
        <nav aria-label="目次" className="flex flex-wrap gap-2 lg:sticky lg:top-6 lg:block lg:space-y-1 lg:self-start">
          {GUIDE_TOC.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              className="block rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground max-lg:border"
            >
              {item.title}
            </a>
          ))}
        </nav>

        <div className="max-w-3xl min-w-0 space-y-10">
          <IntroChapter />
          <DashboardChapter />
          <SitesChapter />
          <UnitsChapter />
          <ContentsChapter />
          <MonitoringChapter />
          <AlertsChapter />
          <AnalyticsChapter />
          <UsersChapter />
          <AccountChapter />
          <FaqChapter />
        </div>
      </div>
    </div>
  )
}
