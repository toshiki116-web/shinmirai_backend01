"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table"
import { Input } from "@/components/ui/input"
import { Plus, Search, Box, Wifi, WifiOff } from "lucide-react"
import { statusLabels, getEffectiveLicenseStatus, formatDateTime, type Unit } from "@/lib/mock-data"
import { UnitDialog } from "@/components/dialogs/unit-dialog"
import { DeleteDialog } from "@/components/dialogs/delete-dialog"
import { HelpLink } from "@/components/guide/help-link"
import { api, ApiClientError, type UnitStatusCounts } from "@/lib/api-client"
import { useAuth } from "@/lib/auth-context"

const PAGE_SIZE = 20
const DEFAULT_STATUS_COUNTS: UnitStatusCounts = { normal: 0, warning: 0, stop: 0, maintenance: 0 }

export default function UnitsPage() {
  const [units, setUnits] = useState<Unit[]>([])
  const [total, setTotal] = useState(0)
  const [keyword, setKeyword] = useState("")
  const [page, setPage] = useState(1)
  const [statusCounts, setStatusCounts] = useState<UnitStatusCounts>(DEFAULT_STATUS_COUNTS)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState("")
  const [createOpen, setCreateOpen] = useState(false)
  const [editUnit, setEditUnit] = useState<Unit | null>(null)
  const [deleteUnit, setDeleteUnit] = useState<Unit | null>(null)
  const { admin } = useAuth()
  const canEdit = admin?.role === "master" || admin?.role === "editor"

  const fetchUnits = useCallback(async () => {
    setIsLoading(true)
    setError("")
    try {
      const data = await api.getUnits({ page, limit: PAGE_SIZE, keyword: keyword || undefined })
      const lastPage = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
      if (page > lastPage) {
        setPage(lastPage)
        return
      }
      setUnits(data.items)
      setTotal(data.total)
      setStatusCounts(data.statusCounts ?? DEFAULT_STATUS_COUNTS)
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "筐体一覧の取得に失敗しました")
    } finally {
      setIsLoading(false)
    }
  }, [page, keyword])

  useEffect(() => {
    void fetchUnits()
  }, [fetchUnits])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const showPagination = total > PAGE_SIZE

  function handleCreateSuccess() {
    if (page === 1) {
      void fetchUnits()
    } else {
      setPage(1)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">筐体管理</h1>
            <HelpLink anchor="units" />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            全{total}筐体を管理しています
          </p>
        </div>
        {canEdit && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            筐体を追加
          </Button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <Card className="border-l-4 border-l-chart-2">
          <CardContent className="pt-4">
            <p className="text-sm text-muted-foreground">正常</p>
            <p className="text-2xl font-bold">{statusCounts.normal}</p>
          </CardContent>
        </Card>
        <Card className="border-l-4 border-l-[oklch(0.7_0.15_60)]">
          <CardContent className="pt-4">
            <p className="text-sm text-muted-foreground">警告</p>
            <p className="text-2xl font-bold">{statusCounts.warning}</p>
          </CardContent>
        </Card>
        <Card className="border-l-4 border-l-destructive">
          <CardContent className="pt-4">
            <p className="text-sm text-muted-foreground">停止</p>
            <p className="text-2xl font-bold">{statusCounts.stop}</p>
          </CardContent>
        </Card>
        <Card className="border-l-4 border-l-muted-foreground">
          <CardContent className="pt-4">
            <p className="text-sm text-muted-foreground">保守中</p>
            <p className="text-2xl font-bold">{statusCounts.maintenance}</p>
          </CardContent>
        </Card>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader className="pb-4">
          <form
            className="relative flex-1 max-w-sm"
            onSubmit={(e) => {
              e.preventDefault()
            }}
          >
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value)
                setPage(1)
              }}
              placeholder="筐体ID・名前・PCUUIDで検索"
              className="pl-9"
            />
          </form>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[140px]">筐体ID</TableHead>
                <TableHead>筐体名</TableHead>
                <TableHead>所属拠点</TableHead>
                <TableHead className="text-center">接続</TableHead>
                <TableHead className="text-center">ステータス</TableHead>
                <TableHead className="text-center">ライセンス</TableHead>
                <TableHead>最終通信</TableHead>
                {canEdit && <TableHead className="w-[80px]" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {units.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={canEdit ? 8 : 7} className="py-10 text-center text-muted-foreground">
                    {isLoading ? "読み込み中..." : "筐体がありません"}
                  </TableCell>
                </TableRow>
              ) : (
                units.map((unit) => (
                  <TableRow key={unit.unitId}>
                    <TableCell className="font-mono text-xs">
                      <Link href={`/units/${unit.unitId}`} className="text-primary hover:underline">
                        {unit.unitId}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Box className="h-4 w-4 text-muted-foreground" />
                        <span className="font-medium">{unit.unitName}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {unit.site ? (
                        <Link href={`/sites/${unit.siteId}`} className="hover:text-foreground hover:underline">
                          {unit.site.siteName}
                        </Link>
                      ) : "-"}
                    </TableCell>
                    <TableCell className="text-center">
                      {unit.connectionMode === "online" ? (
                        <Wifi className="mx-auto h-4 w-4 text-chart-2" />
                      ) : (
                        <WifiOff className="mx-auto h-4 w-4 text-muted-foreground" />
                      )}
                    </TableCell>
                    <TableCell className="text-center">
                      <Badge variant={statusLabels[unit.status]?.variant ?? "secondary"}>
                        {statusLabels[unit.status]?.label ?? unit.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-center">
                      {(() => {
                        const effectiveLicenseStatus = getEffectiveLicenseStatus(unit.licenseStatus, unit.licenseExpiredAt)
                        return (
                          <Badge variant={statusLabels[effectiveLicenseStatus]?.variant ?? "secondary"}>
                            {statusLabels[effectiveLicenseStatus]?.label ?? effectiveLicenseStatus}
                          </Badge>
                        )
                      })()}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {unit.lastSeenAt ? formatDateTime(unit.lastSeenAt) : "-"}
                    </TableCell>
                    {canEdit && (
                      <TableCell>
                        <div className="flex gap-1">
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setEditUnit(unit)}>
                            編集
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-destructive hover:text-destructive" onClick={() => setDeleteUnit(unit)}>
                            削除
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {showPagination && (
            <div className="flex items-center justify-end gap-3 border-t px-6 py-4">
              <span className="text-sm text-muted-foreground">
                {page} / {totalPages} ページ（全{total}件）
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={isLoading || page <= 1}
                >
                  前へ
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={isLoading || page >= totalPages}
                >
                  次へ
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {canEdit && (
        <>
          <UnitDialog open={createOpen} onOpenChange={setCreateOpen} onSuccess={handleCreateSuccess} />
          <UnitDialog open={!!editUnit} onOpenChange={(v) => !v && setEditUnit(null)} unit={editUnit} onSuccess={fetchUnits} />
          <DeleteDialog
            open={!!deleteUnit}
            onOpenChange={(v) => !v && setDeleteUnit(null)}
            title="筐体を削除"
            description={`${deleteUnit?.unitName}（${deleteUnit?.unitId}）を削除します。この操作は取り消せません。`}
            onConfirm={() => api.deleteUnit(deleteUnit!.unitId)}
            onSuccess={fetchUnits}
          />
        </>
      )}
    </div>
  )
}
