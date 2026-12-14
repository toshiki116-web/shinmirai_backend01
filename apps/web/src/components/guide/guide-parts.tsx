import { Children, type ReactNode } from "react"
import { AlertTriangle, Info, ShieldCheck, type LucideIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { getAlertLevelBadge, statusLabels } from "@/lib/mock-data"
import type { AdminRole } from "@/lib/api-client"

type BadgeVariant = "default" | "secondary" | "destructive" | "outline"
type Permission = "all" | "editor" | "master"

export function GuideChapter({
  id,
  title,
  icon: Icon,
  lead,
  children,
}: {
  id: string
  title: string
  icon: LucideIcon
  lead?: string
  children: ReactNode
}) {
  return (
    <section id={id} className="scroll-mt-6">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="h-5 w-5" />
        </div>
        <h2 className="text-xl font-bold">{title}</h2>
      </div>
      {lead && <p className="mt-2 text-sm leading-7 text-muted-foreground">{lead}</p>}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  )
}

export function PermissionBadge({ permission }: { permission: Permission }) {
  if (permission === "all") return null
  if (permission === "editor") return <Badge variant="secondary">編集者以上</Badge>
  return (
    <Badge variant="default">
      <ShieldCheck />
      マスターのみ
    </Badge>
  )
}

export function GuideTask({
  title,
  permission,
  children,
}: {
  title: string
  permission: Permission
  children: ReactNode
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base font-semibold">{title}</CardTitle>
          <PermissionBadge permission={permission} />
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm leading-7">{children}</CardContent>
    </Card>
  )
}

export function GuideSteps({ children }: { children: ReactNode }) {
  return (
    <ol className="space-y-3">
      {Children.toArray(children).map((child, index) => (
        <li key={index} className="flex gap-3">
          <span className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground">
            {index + 1}
          </span>
          <div className="min-w-0 flex-1">{child}</div>
        </li>
      ))}
    </ol>
  )
}

// 箇条書き（番号なしの説明）
export function GuideList({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-3 pl-5">{children}</ul>
}

// 実ボタンの見た目を再現した表示専用の部品（クリック不可）
export function UiButton({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-md border bg-background px-2 py-0.5 text-xs font-medium">
      {children}
    </span>
  )
}

export function GuideCallout({
  tone,
  title,
  children,
}: {
  tone: "info" | "warning"
  title?: string
  children: ReactNode
}) {
  const isWarning = tone === "warning"
  const Icon = isWarning ? AlertTriangle : Info
  return (
    <div
      role="note"
      className={`flex gap-3 rounded-lg border p-3 ${
        isWarning ? "border-destructive/30 bg-destructive/5" : "border-primary/30 bg-primary/5"
      }`}
    >
      <Icon className={`mt-1 h-4 w-4 shrink-0 ${isWarning ? "text-destructive" : "text-primary"}`} />
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium">{title}</p>}
        <div>{children}</div>
      </div>
    </div>
  )
}

// 実画面と同じ色・文言にするため statusLabels から引く（ここで再定義しない）
export function StatusBadge({ k }: { k: string }) {
  const s = statusLabels[k]
  return <Badge variant={s.variant} className="mx-0.5 align-middle">{s.label}</Badge>
}

// アラート重要度。アラート一覧の行バッジと同じ getAlertLevelBadge から引く
export function LevelBadge({ k }: { k: "info" | "warning" | "error" | "critical" }) {
  const s = getAlertLevelBadge(k)
  return <Badge variant={s.variant} className="mx-0.5 align-middle">{s.label}</Badge>
}

export function StatusLegend({
  items,
}: {
  items: { label: string; variant: BadgeVariant; description: ReactNode }[]
}) {
  return (
    <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 rounded-lg border p-4 text-sm leading-7">
      {items.map((item) => (
        <div key={item.label} className="contents">
          <div>
            <Badge variant={item.variant}>{item.label}</Badge>
          </div>
          <p>{item.description}</p>
        </div>
      ))}
    </div>
  )
}

const ROLE_LABELS: Record<AdminRole, string> = {
  master: "マスター",
  editor: "編集者",
  viewer: "閲覧者",
}

export function RoleBadge({ role }: { role: AdminRole | undefined }) {
  if (!role) return null
  return <Badge variant="outline">{ROLE_LABELS[role]}</Badge>
}

// StatusLegend の行を statusLabels / getAlertLevelBadge から作る
export function statusItem(k: string, description: ReactNode) {
  return { ...statusLabels[k], description }
}

export function levelItem(k: "info" | "warning" | "error" | "critical", description: ReactNode) {
  return { ...getAlertLevelBadge(k), description }
}
