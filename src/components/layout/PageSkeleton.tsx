"use client";

import { RefreshCw, WifiOff } from "lucide-react";

export function PageSkeleton() {
  return (
    <div className="mx-auto max-w-lg animate-pulse space-y-4 px-4 pt-5">
      <div className="flex items-center justify-between">
        <div className="space-y-1.5">
          <div className="h-3 w-20 rounded-full bg-slate-200" />
          <div className="h-6 w-32 rounded-lg bg-slate-200" />
        </div>
        <div className="h-8 w-16 rounded-full bg-slate-200" />
      </div>

      <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
        <div className="h-4 w-24 rounded bg-slate-200" />
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <div className="h-24 rounded-2xl bg-slate-100" />
          <div className="h-24 rounded-2xl bg-slate-100" />
        </div>
      </div>

      <div className="space-y-2.5 rounded-2xl border border-slate-200/80 bg-white p-4">
        <div className="h-4 w-32 rounded bg-slate-200" />
        <div className="h-10 rounded-xl bg-slate-100" />
        <div className="h-10 rounded-xl bg-slate-100" />
        <div className="h-10 rounded-xl bg-slate-100" />
      </div>
    </div>
  );
}

export function PageRetryError({
  message = "通信が一時的に不安定でした。もう一度お試しください。",
  onRetry,
}: {
  message?: string;
  onRetry: () => void;
}) {
  return (
    <div className="mx-auto flex min-h-[55dvh] max-w-lg items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-xs">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
          <WifiOff className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-base font-bold text-slate-900">
          読み込みに失敗しました
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-slate-500">{message}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
        >
          <RefreshCw className="h-4 w-4" />
          再読み込み
        </button>
      </div>
    </div>
  );
}
