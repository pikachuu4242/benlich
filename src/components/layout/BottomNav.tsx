"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Package, Wallet, Menu } from "lucide-react";

const MORE_SUBPATHS = [
  "/more",
  "/calendar",
  "/chores",
  "/shopping",
  "/board",
  "/settings",
];

export function BottomNav() {
  const pathname = usePathname();

  const tabs = [
    {
      href: "/",
      label: "ホーム",
      icon: Home,
      active: pathname === "/",
    },
    {
      href: "/inventory",
      label: "在庫",
      icon: Package,
      active: pathname.startsWith("/inventory"),
    },
    {
      href: "/budget",
      label: "家計簿",
      icon: Wallet,
      active: pathname.startsWith("/budget"),
    },
    {
      href: "/more",
      label: "その他",
      icon: Menu,
      active: MORE_SUBPATHS.some((p) => pathname.startsWith(p)),
    },
  ];

  return (
    <nav
      aria-label="メインナビゲーション"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur pb-safe"
    >
      <div className="mx-auto grid max-w-lg grid-cols-4">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`flex min-h-[58px] flex-col items-center justify-center gap-1 px-2 py-2 text-xs font-medium transition ${
                tab.active
                  ? "text-teal-700"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Icon
                className={`h-5 w-5 ${tab.active ? "stroke-[2.4]" : "stroke-[1.9]"}`}
              />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
