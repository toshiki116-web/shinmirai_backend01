export type Site = {
  siteId: string
  siteName: string
  address: string | null
  phoneNumber: string | null
  note: string | null
  status: "active" | "warning" | "stopped"
  createdAt: string
  updatedAt: string
  unitCount: number
}

export type Unit = {
  unitId: string
  siteId: string | null
  unitName: string
  pcUuid: string | null
  connectionMode: "online" | "offline"
  status: "normal" | "warning" | "stop" | "maintenance"
  alertMessage: string | null
  licenseStatus: "valid" | "expired" | "suspended" | "unknown"
  licenseExpiredAt: string | null
  lastSeenAt: string | null
  createdAt: string
  updatedAt: string
  site: { siteId: string; siteName: string } | null
}

export type Content = {
  contentId: string
  contentName: string
  language: string
  deliveryType: "general" | "limited"
  statusCategory: "status1" | "status2" | "status3"
  filePath: string | null
  fileSize: string | null
  checksum: string | null
  mimeType: string | null
  uploadStatus: "none" | "uploading" | "ready" | "failed"
  thumbnailPath?: string | null
  thumbnailMimeType?: string | null
  thumbnailStatus?: "none" | "uploading" | "ready" | "failed"
  thumbnailUrl?: string | null
  version: number
  isActive: boolean
  createdAt: string
  updatedAt: string
  assignedSiteCount: number
}

export type DeviceAlert = {
  id: string
  unitId: string
  alertType: string
  deviceName: string | null
  detail: string | null
  level: string
  occurredAt: string
  createdAt: string
  unit: { unitId: string; unitName: string; site: { siteId: string; siteName: string } | null }
}

/**
 * ライセンス表示用の実効ステータスを導出する。
 * 保存値が valid でも有効期限を過ぎていれば expired として表示する。
 * DBは書き換えず、停止は管理者が手動で suspended/expired を選んだ場合のみ行う。
 */
export function getEffectiveLicenseStatus(
  licenseStatus: Unit["licenseStatus"],
  licenseExpiredAt: string | null,
): Unit["licenseStatus"] {
  if (
    licenseStatus === "valid" &&
    licenseExpiredAt &&
    new Date(licenseExpiredAt) < new Date()
  ) {
    return "expired"
  }
  return licenseStatus
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ja-JP", { year: "numeric", month: "2-digit", day: "2-digit" })
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("ja-JP", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
}

export function formatFileSize(bytes: string | null): string {
  if (!bytes) return "-"
  const n = Number(bytes)
  if (n < 1024) return `${n} B`
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`
  return `${(n / 1073741824).toFixed(2)} GB`
}

export const statusLabels: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  active: { label: "稼働中", variant: "default" },
  warning: { label: "警告", variant: "destructive" },
  stopped: { label: "停止", variant: "secondary" },
  normal: { label: "正常", variant: "default" },
  stop: { label: "停止", variant: "secondary" },
  maintenance: { label: "保守中", variant: "outline" },
  valid: { label: "有効", variant: "default" },
  expired: { label: "期限切れ", variant: "destructive" },
  suspended: { label: "停止", variant: "destructive" },
  unknown: { label: "未確認", variant: "secondary" },
  online: { label: "オンライン", variant: "default" },
  offline: { label: "オフライン", variant: "secondary" },
  general: { label: "一般配信", variant: "default" },
  limited: { label: "限定配信", variant: "outline" },
  status1: { label: "ステータス1", variant: "default" },
  status2: { label: "ステータス2", variant: "secondary" },
  status3: { label: "ステータス3", variant: "outline" },
  none: { label: "未アップロード", variant: "secondary" },
  uploading: { label: "アップロード中", variant: "outline" },
  ready: { label: "配信可能", variant: "default" },
  failed: { label: "失敗", variant: "destructive" },
  info: { label: "INFO", variant: "secondary" },
  error: { label: "ERROR", variant: "destructive" },
  critical: { label: "CRITICAL", variant: "destructive" },
}

export const ALERT_LEVELS = ["info", "warning", "error", "critical"] as const

// 既知4値だけ statusLabels を使い、それ以外は受信した値をそのまま表示する
export function getAlertLevelBadge(level: string): { label: string; variant: "default" | "secondary" | "destructive" | "outline" } {
  if ((ALERT_LEVELS as readonly string[]).includes(level)) return statusLabels[level]
  return { label: level, variant: "outline" }
}
