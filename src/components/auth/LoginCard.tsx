"use client";

import { useState } from "react";
import { Home, AlertCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

interface LoginCardProps {
  errorCode?: string;
}

const ERROR_MESSAGES: Record<string, string> = {
  unauthorized:
    "この Google アカウントは利用が許可されていません。登録済みのアカウントでログインしてください。",
  auth_failed: "ログイン処理に失敗しました。もう一度お試しください。",
  config:
    "環境変数（Supabase）が設定されていません。.env.local の設定を確認してください。",
};

export function LoginCard({ errorCode }: LoginCardProps) {
  const [loading, setLoading] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);

  const errorMessage =
    clientError ??
    (errorCode
      ? (ERROR_MESSAGES[errorCode] ?? ERROR_MESSAGES.auth_failed)
      : null);

  async function handleGoogleLogin() {
    setLoading(true);
    setClientError(null);
    try {
      const supabase = createClient();
      const redirectTo = `${window.location.origin}/auth/callback`;
      // 通常時はアカウント選択を強制せず、unauthorized 等で弾かれた直後のみ切り替え可能にする
      const queryParams =
        errorCode === "unauthorized"
          ? { prompt: "select_account" }
          : undefined;

      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          ...(queryParams ? { queryParams } : {}),
        },
      });
      if (error) {
        setClientError("Google ログインの開始に失敗しました。");
        setLoading(false);
      }
    } catch {
      setClientError(
        "Supabase クライアントの初期化に失敗しました。環境変数を確認してください。"
      );
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-7 shadow-sm">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-sm">
          <Home className="h-7 w-7" />
        </div>

        <h1 className="text-center text-xl font-bold text-slate-900">
          Benlich
        </h1>
        <p className="mt-2 text-center text-sm text-slate-500">
          登録された2名専用の生活アプリです
        </p>

        {errorMessage && (
          <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={loading}
          className="mt-6 flex min-h-[48px] w-full items-center justify-center gap-3 rounded-2xl bg-teal-700 px-4 py-3 text-base font-semibold text-white shadow-sm transition active:scale-[0.99] hover:bg-teal-800 disabled:opacity-60"
        >
          {loading ? "Google へ移動中..." : "Google でログイン"}
        </button>

        <p className="mt-5 text-center text-xs leading-relaxed text-slate-400">
          許可された2つのメールアドレス以外は
          <br />
          ログイン・登録できません。
        </p>
      </div>
    </div>
  );
}
