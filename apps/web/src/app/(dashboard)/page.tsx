"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { HelpLink } from "@/components/guide/help-link"
import { MapPin, Box, Film, AlertTriangle } from "lucide-react"
import { api, ApiClientError, type AlertsResponse, type AnalyticsSummary, type UnitStatusCounts } from "@/lib/api-client"
import { getAlertLevelBadge, formatDateTime } from "@/lib/mock-data"

const RECENT_ALERT_LIMIT = 5
const BAR_COLORS = ["bg-primary", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5", "bg-chart-1"]

type DashboardData = {
  activeSiteCount: number
  siteTotal: number
  unitTotal: number
  statusCounts: UnitStatusCounts
  contentTotal: number
  alerts: AlertsResponse
  analytics: AnalyticsSummary
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    let ignore = false
    async function load() {
      try {
        // TODO(2026-12-14): 簡易実装 — 拠点が100件を超えたら稼働拠点数が不正確。超える見込みが出たら集計APIを追加
        const [sites, units, contents, alerts, analytics] = await Promise.all([
          api.getSites({ limit: 100 }),
          api.getUnits({ limit: 1 }),
          api.getContents({ limit: 1 }),
          api.getAlerts({ limit: RECENT_ALERT_LIMIT }),
          api.getAnalytics(),
        ])
        if (ignore) return
        setData({
          activeSiteCount: sites.items.filter((s) => s.status === "active").length,
          siteTotal: sites.items.length,
          unitTotal: units.total,
          statusCounts: units.statusCounts ?? { normal: 0, warning: 0, stop: 0, maintenance: 0 },
          contentTotal: contents.total,
          alerts,
          analytics,
        })
      } catch (err) {
        if (!ignore) setError(err instanceof ApiClientError ? err.message : "ダッシュボードの取得に失敗しました")
      }
    }
    void load()
    return () => {
      ignore = true
    }
  }, [])

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
        {error}
      </div>
    )
  }
  if (!data) {
    return <p className="py-10 text-center text-sm text-muted-foreground">読み込み中...</p>
  }

  const { statusCounts, unitTotal, analytics } = data
  const warningCount = statusCounts.warning
  const stats = [
    {
      title: "稼働拠点",
      value: String(data.activeSiteCount),
      description: `全${data.siteTotal}拠点中`,
      icon: MapPin,
    },
    {
      title: "稼働筐体",
      value: String(statusCounts.normal),
      description: `全${unitTotal}台中`,
      icon: Box,
      trend: `${unitTotal === 0 ? "-" : `${Math.round((statusCounts.normal / unitTotal) * 100)}%`} 稼働率`,
    },
    {
      title: "配信コンテンツ",
      value: String(data.contentTotal),
      description: "登録済み",
      icon: Film,
    },
    {
      title: "アラート",
      value: String(warningCount),
      description: "警告中の筐体",
      icon: AlertTriangle,
      alert: warningCount >= 1,
    },
  ]
  const maxSiteUse = Math.max(...analytics.sites.map((s) => s.recentTotal), 1)

  return (
    <div className="space-y-8">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">ダッシュボード</h1>
          <HelpLink anchor="dashboard" />
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          システム全体の稼働状況を確認できます
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => (
          <Card key={stat.title} className="relative overflow-hidden">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {stat.title}
              </CardTitle>
              <stat.icon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">{stat.value}</div>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  {stat.description}
                </span>
                {stat.trend && (
                  <Badge variant="secondary" className="text-[10px]">
                    {stat.trend}
                  </Badge>
                )}
              </div>
            </CardContent>
            {stat.alert && (
              <div className="absolute inset-x-0 bottom-0 h-0.5 bg-destructive" />
            )}
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              <Link href="/alerts" className="hover:underline">最近のアラート</Link>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {data.alerts.items.length === 0 && (
                <p className="py-4 text-center text-sm text-muted-foreground">アラートはありません</p>
              )}
              {data.alerts.items.map((alert) => {
                const levelColor =
                  alert.level === "critical" ? "bg-destructive" :
                  alert.level === "error" ? "bg-destructive/80" :
                  alert.level === "warning" ? "bg-[oklch(0.7_0.15_60)]" :
                  "bg-muted-foreground"
                const badge = getAlertLevelBadge(alert.level)
                return (
                  <div key={alert.id} className="flex items-start gap-3 rounded-lg border p-3">
                    <div className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${levelColor}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">
                        {alert.unit.unitName} {alert.alertType}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {alert.unit.site ? `${alert.unit.site.siteName} · ` : ""}
                        {formatDateTime(alert.occurredAt)}
                      </p>
                    </div>
                    <Badge variant={badge.variant} className="text-[10px]">
                      {badge.label}
                    </Badge>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">直近7日間の利用状況</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">総利用回数</span>
                <span className="text-2xl font-bold">{analytics.recentTotal.toLocaleString()}</span>
              </div>
              {analytics.sites.map((site, i) => (
                <div key={site.siteId} className="space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">{site.siteName}</span>
                    <span className="font-medium">{site.recentTotal.toLocaleString()}回</span>
                  </div>
                  <div className="h-2 rounded-full bg-secondary">
                    <div
                      className={`h-2 rounded-full ${BAR_COLORS[i % BAR_COLORS.length]}`}
                      style={{ width: `${(site.recentTotal / maxSiteUse) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
