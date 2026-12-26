"use client";

import Link from "next/link";
import {
  CalendarDays,
  CheckSquare,
  ShoppingCart,
  MessageSquare,
  Settings,
  ChevronRight,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { useAppSession } from "@/components/providers/AppProvider";

export default function MorePage() {
  const { myProfile, partnerProfile } = useAppSession();

  const items = [
    {
      href: "/board",
      title: "伝言板",
      description: "伝言メモ・ピン留め・見たよ確認",
      icon: MessageSquare,
    },
    {
      href: "/calendar",
      title: "カレンダー",
      description: "共有予定・自分のみ（非公開）・帰宅予定",
      icon: CalendarDays,
    },
    {
      href: "/chores",
      title: "家事タスク",
      description: "担当・期限・繰り返し・ジャンル管理",
      icon: CheckSquare,
    },
    {
      href: "/shopping",
      title: "買い物リスト",
      description: "共有・個人の買い物メモと在庫引き継ぎ",
      icon: ShoppingCart,
    },
    {
      href: "/settings",
      title: "設定",
      description: "表示名・プッシュ通知・ログアウト",
      icon: Settings,
    },
  ];

  return (
    <div>
      <PageHeader
        title="その他"
        subtitle={`${myProfile.display_name} としてログイン中${
          partnerProfile
            ? ` ・ 相手: ${partnerProfile.display_name}`
            : " ・ 相手: 未登録"
        }`}
      />
      <main className="mx-auto max-w-lg space-y-2.5 px-4 py-4">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="flex min-h-[64px] items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-xs transition active:scale-[0.99] hover:border-teal-200"
            >
              <div className="flex items-center gap-3.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <Icon className="h-5 w-5" />
                </span>
                <div>
                  <span className="text-sm font-semibold text-slate-900">
                    {item.title}
                  </span>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {item.description}
                  </p>
                </div>
              </div>
              <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
            </Link>
          );
        })}
      </main>
    </div>
  );
}
