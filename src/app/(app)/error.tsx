"use client";

import { RefreshCw, WifiOff } from "lucide-react";

interface AppErrorPageProps {
  reset: () => void;
}

export default function AppErrorPage({ reset }: AppErrorPageProps) {
  return (
    <div className="flex min-h-[70dvh] items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-xs">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
          <WifiOff className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-base font-bold text-slate-900">
          通信が一時的に不安定でした
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-slate-500">
          アプリの復帰直後や電波状況により読み込みに失敗しました。ログイン状態は保持されていますので、再読み込みをお試しください。
        </p>
        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
          >
            <RefreshCw className="h-4 w-4" />
            再読み込み
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[40px] w-full rounded-2xl border border-slate-200 px-4 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            ページ全体を更新
          </button>
        </div>
      </div>
    </div>
  );
}
