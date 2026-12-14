import Link from "next/link"
import { CircleHelp } from "lucide-react"

// 各画面の見出し横に置き、操作ガイドの該当章へ移動する
export function HelpLink({ anchor }: { anchor: string }) {
  return (
    <Link
      href={`/guide#${anchor}`}
      aria-label="この画面の操作ガイドを開く"
      title="操作ガイド"
      className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      <CircleHelp className="h-4 w-4" />
    </Link>
  )
}
