"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import {
  Bell,
  BellOff,
  Smartphone,
  Send,
  LogOut,
  Check,
  User,
  Moon,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { urlBase64ToUint8Array } from "@/lib/push/client";
import { formatTimeShort } from "@/lib/date";
import { useAppSession } from "@/components/providers/AppProvider";
import { fetchNotificationSettings } from "@/lib/client-fetchers";
import { swrKeys } from "@/lib/swr-keys";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageRetryError, PageSkeleton } from "@/components/layout/PageSkeleton";
import type { NotificationMode, NotificationSettings } from "@/lib/types";

type ModeFieldKey =
  | "return_change_mode"
  | "chore_assigned_mode"
  | "shopping_added_mode"
  | "board_post_mode";

type ReminderToggleKey =
  | "remind_morning"
  | "remind_evening"
  | "remind_month_end";

const MODE_LABELS: Record<NotificationMode, string> = {
  instant: "即時",
  digest: "まとめ",
  off: "オフ",
};

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

export function SettingsClient() {
  const { myProfile, partnerProfile, updateMyDisplayName } = useAppSession();
  const {
    data: settings,
    error: settingsError,
    mutate: mutateSettings,
  } = useSWR(swrKeys.notificationSettings(myProfile.id), () =>
    fetchNotificationSettings(myProfile.id)
  );

  const [displayName, setDisplayName] = useState(myProfile.display_name);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const [pushSupported, setPushSupported] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [pushLoading, setPushLoading] = useState(false);
  const [testLoading, setTestLoading] = useState(false);

  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    setDisplayName(myProfile.display_name);
  }, [myProfile.display_name]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const ua = navigator.userAgent;
    const iosDetected =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setIsIos(iosDetected);

    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setIsStandalone(standalone);

    const supported =
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window;
    setPushSupported(supported);

    if (supported) {
      navigator.serviceWorker.ready
        .then((reg) => reg.pushManager.getSubscription())
        .then((sub) => {
          setIsSubscribed(Boolean(sub));
        })
        .catch(() => {
          setIsSubscribed(false);
        });
    }
  }, []);

  if (!settings && settingsError) {
    return <PageRetryError onRetry={() => void mutateSettings()} />;
  }

  if (!settings) {
    return (
      <div>
        <PageHeader title="設定" backHref="/more" />
        <PageSkeleton />
      </div>
    );
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = displayName.trim();
    if (!trimmed) {
      setMessage({ type: "error", text: "表示名を入力してください。" });
      return;
    }
    setSavingProfile(true);
    setMessage(null);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from("profiles")
        .update({ display_name: trimmed })
        .eq("id", myProfile.id);

      if (error) {
        setMessage({ type: "error", text: "表示名の保存に失敗しました。" });
        return;
      }
      updateMyDisplayName(trimmed);
      setMessage({ type: "success", text: "表示名を更新しました。" });
    } finally {
      setSavingProfile(false);
    }
  }

  async function persistSettings(next: NotificationSettings) {
    const prev = settings;
    void mutateSettings(next, { revalidate: false });
    setSavingSettings(true);
    setMessage(null);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("notification_settings")
        .upsert(
          {
            user_id: myProfile.id,
            notify_return_change: next.return_change_mode === "instant",
            notify_chore_assigned: next.chore_assigned_mode === "instant",
            notify_shopping_added: next.shopping_added_mode === "instant",
            notify_board_post: next.board_post_mode === "instant",
            return_change_mode: next.return_change_mode,
            chore_assigned_mode: next.chore_assigned_mode,
            shopping_added_mode: next.shopping_added_mode,
            board_post_mode: next.board_post_mode,
            quiet_hours_enabled: next.quiet_hours_enabled,
            quiet_start: next.quiet_start,
            quiet_end: next.quiet_end,
            remind_morning: next.remind_morning,
            remind_evening: next.remind_evening,
            remind_month_end: next.remind_month_end,
          },
          { onConflict: "user_id" }
        )
        .select("*")
        .single();

      if (error || !data) {
        void mutateSettings(prev, { revalidate: false });
        setMessage({ type: "error", text: "通知設定の保存に失敗しました。" });
        return;
      }
      const saved = data as NotificationSettings;
      void mutateSettings(
        {
          ...saved,
          quiet_start: formatTimeShort(saved.quiet_start) || "23:00",
          quiet_end: formatTimeShort(saved.quiet_end) || "07:00",
          remind_morning: saved.remind_morning ?? true,
          remind_evening: saved.remind_evening ?? true,
          remind_month_end: saved.remind_month_end ?? true,
        },
        { revalidate: false }
      );
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleModeChange(key: ModeFieldKey, mode: NotificationMode) {
    await persistSettings({
      ...settings!,
      [key]: mode,
    });
  }

  async function handleQuietHoursToggle() {
    await persistSettings({
      ...settings!,
      quiet_hours_enabled: !settings!.quiet_hours_enabled,
    });
  }

  async function handleQuietTimeChange(
    field: "quiet_start" | "quiet_end",
    value: string
  ) {
    if (!value) return;
    await persistSettings({
      ...settings!,
      [field]: value,
    });
  }

  async function handleReminderToggle(key: ReminderToggleKey) {
    await persistSettings({
      ...settings!,
      [key]: !settings![key],
    });
  }

  async function handleSubscribePush() {
    setMessage(null);
    if (!VAPID_PUBLIC_KEY) {
      setMessage({
        type: "error",
        text: "VAPID公開鍵（NEXT_PUBLIC_VAPID_PUBLIC_KEY）が未設定です。",
      });
      return;
    }
    if (!pushSupported) {
      setMessage({
        type: "error",
        text: "このブラウザは Web Push 通知に対応していません。",
      });
      return;
    }

    setPushLoading(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setMessage({
          type: "error",
          text: "通知の許可が拒否されています。ブラウザまたは端末の設定から許可してください。",
        });
        return;
      }

      const registration = await navigator.serviceWorker.ready;
      const existingSub = await registration.pushManager.getSubscription();
      const subscription =
        existingSub ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(
            VAPID_PUBLIC_KEY
          ) as BufferSource,
        }));

      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      });

      if (!res.ok) {
        setMessage({
          type: "error",
          text: "サーバーへの購読登録に失敗しました。",
        });
        return;
      }

      setIsSubscribed(true);
      setMessage({
        type: "success",
        text: "この端末でのプッシュ通知を有効にしました。",
      });
    } catch {
      setMessage({
        type: "error",
        text: "通知の登録中にエラーが発生しました（HTTPSまたはホーム画面アプリから実行してください）。",
      });
    } finally {
      setPushLoading(false);
    }
  }

  async function handleUnsubscribePush() {
    setPushLoading(true);
    setMessage(null);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        const endpoint = subscription.endpoint;
        await subscription.unsubscribe();
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint }),
        });
      }
      setIsSubscribed(false);
      setMessage({
        type: "success",
        text: "この端末でのプッシュ通知を解除しました。",
      });
    } catch {
      setMessage({ type: "error", text: "通知の解除に失敗しました。" });
    } finally {
      setPushLoading(false);
    }
  }

  async function handleSendTestPush() {
    setTestLoading(true);
    setMessage(null);
    try {
      const res = await fetch("/api/push/test", { method: "POST" });
      const data = (await res.json()) as {
        sent?: number;
        skipped?: string;
        error?: string;
      };
      if (!res.ok) {
        setMessage({
          type: "error",
          text: data.error || "テスト通知の送信に失敗しました。",
        });
        return;
      }
      if (data.skipped === "vapid_not_configured") {
        setMessage({
          type: "error",
          text: "サーバー側の VAPID 環境変数が未設定です。",
        });
        return;
      }
      if ((data.sent ?? 0) > 0) {
        setMessage({
          type: "success",
          text: "テスト通知を送信しました。端末に届くかご確認ください。",
        });
      } else {
        setMessage({
          type: "error",
          text: "有効な購読情報が見つかりませんでした。いったん通知を有効にしてください。",
        });
      }
    } catch {
      setMessage({ type: "error", text: "通信エラーが発生しました。" });
    } finally {
      setTestLoading(false);
    }
  }

  async function handleLogout() {
    const supabase = createClient();
    await supabase.auth.signOut();
    // SWR メモリキャッシュを確実に消去するためフル遷移
    window.location.replace("/login");
  }

  const modeItems: {
    key: ModeFieldKey;
    title: string;
    description: string;
  }[] = [
    {
      key: "return_change_mode",
      title: "相手の帰宅変更",
      description: "相手が帰宅時刻・在宅・夕食要否を変更したとき",
    },
    {
      key: "chore_assigned_mode",
      title: "家事の割り当て",
      description: "相手から自分に家事タスクが割り当てられたとき",
    },
    {
      key: "shopping_added_mode",
      title: "買い物リスト追加",
      description: "相手が共有の買い物リストに品目を追加したとき",
    },
    {
      key: "board_post_mode",
      title: "伝言板（自分宛て）",
      description: "相手から自分宛ての伝言が投稿されたとき",
    },
  ];

  const reminderItems: {
    key: ReminderToggleKey;
    title: string;
    description: string;
  }[] = [
    {
      key: "remind_morning",
      title: "朝のリマインド（8時頃）",
      description: "帰宅予定入力・期限間近の食材・当日期限の家事をお知らせ",
    },
    {
      key: "remind_evening",
      title: "夕方の未入力リマインド（17時頃）",
      description: "当日の帰宅予定がまだ未入力のときだけお知らせ",
    },
    {
      key: "remind_month_end",
      title: "月末の精算リマインド（月末19時頃）",
      description: "月末に未精算の共有費があるときだけお知らせ",
    },
  ];

  return (
    <div>
      <PageHeader title="設定" backHref="/more" />

      <main className="mx-auto max-w-lg space-y-4 px-4 py-4">
        {message && (
          <div
            className={`rounded-2xl px-4 py-3 text-xs font-medium ${
              message.type === "success"
                ? "border border-teal-200 bg-teal-50 text-teal-800"
                : "border border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {message.text}
          </div>
        )}

        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-bold text-slate-900">プロフィール</h2>
          </div>

          <form onSubmit={handleSaveProfile} className="mt-3 space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600">
                表示名（例: ユーザーA / ユーザーB）
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={30}
                  required
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  <Check className="h-4 w-4" />
                  保存
                </button>
              </div>
            </div>

            <div className="space-y-1 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
              <p>ログイン中: {myProfile.email}</p>
              <p>
                相手:{" "}
                {partnerProfile
                  ? `${partnerProfile.display_name}（登録済み）`
                  : "未登録（相手の初回ログイン待ち）"}
              </p>
            </div>
          </form>
        </section>

        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-bold text-slate-900">
              プッシュ通知（この端末）
            </h2>
          </div>

          <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/90 p-3 text-xs leading-relaxed text-amber-950">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">iPhone（Safari）をご利用の場合</p>
              <p className="mt-0.5 text-amber-900">
                Safari の共有ボタン →「ホーム画面に追加」をしてから、
                <strong>ホーム画面のアイコン</strong>
                よりアプリを開いて通知を有効化してください。
              </p>
              {isIos && !isStandalone && (
                <p className="mt-1 font-semibold text-amber-800">
                  ※ 現在ブラウザから開いています。ホーム画面追加後に有効化できます。
                </p>
              )}
            </div>
          </div>

          <div className="mt-3.5 space-y-2.5">
            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5 text-xs">
              <span className="text-slate-600">この端末の通知状態</span>
              <span
                className={`font-semibold ${
                  isSubscribed ? "text-teal-700" : "text-slate-500"
                }`}
              >
                {!pushSupported
                  ? "未対応環境"
                  : isSubscribed
                    ? "有効（購読済み）"
                    : "無効"}
              </span>
            </div>

            {isSubscribed ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={testLoading}
                  onClick={handleSendTestPush}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60"
                >
                  <Send className="h-4 w-4" />
                  {testLoading ? "送信中..." : "テスト通知"}
                </button>
                <button
                  type="button"
                  disabled={pushLoading}
                  onClick={handleUnsubscribePush}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  <BellOff className="h-4 w-4" />
                  通知を解除
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={pushLoading || !pushSupported}
                onClick={handleSubscribePush}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                <Bell className="h-4 w-4" />
                {pushLoading ? "設定中..." : "この端末の通知を有効にする"}
              </button>
            )}
          </div>

          <div className="mt-5 border-t border-slate-100 pt-4">
            <h3 className="text-xs font-bold text-slate-700">
              通知の詳細設定（自分専用・相手非公開）
            </h3>
            <ul className="mt-3 divide-y divide-slate-100">
              {modeItems.map((item) => {
                const currentMode = settings[item.key];
                return (
                  <li key={item.key} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900">
                          {item.title}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {item.description}
                        </p>
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1">
                      {(["instant", "digest", "off"] as NotificationMode[]).map(
                        (mode) => (
                          <button
                            key={mode}
                            type="button"
                            disabled={savingSettings}
                            onClick={() => handleModeChange(item.key, mode)}
                            className={`min-h-[34px] rounded-lg text-xs font-semibold transition ${
                              currentMode === mode
                                ? mode === "instant"
                                  ? "bg-teal-700 text-white shadow-2xs"
                                  : mode === "digest"
                                    ? "bg-amber-500 text-white shadow-2xs"
                                    : "bg-slate-700 text-white shadow-2xs"
                                : "text-slate-600"
                            }`}
                          >
                            {MODE_LABELS[mode]}
                          </button>
                        )
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2.5 text-[11px] leading-relaxed text-slate-400">
              ※「まとめ」選択時は即時通知を送らず保留し、毎日 20 時頃にまとめて通知します。
            </p>
          </div>

          <div className="mt-5 border-t border-slate-100 pt-4">
            <h3 className="text-xs font-bold text-slate-700">
              定期リマインド通知（自分専用・個別 ON/OFF）
            </h3>
            <ul className="mt-3 divide-y divide-slate-100">
              {reminderItems.map((item) => {
                const enabled = settings[item.key];
                return (
                  <li
                    key={item.key}
                    className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {item.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      disabled={savingSettings}
                      onClick={() => handleReminderToggle(item.key)}
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition ${
                        enabled ? "bg-teal-600" : "bg-slate-300"
                      } disabled:opacity-60`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                          enabled ? "translate-x-6" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="mt-5 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Moon className="h-4 w-4 text-teal-700" />
                <div>
                  <p className="text-sm font-medium text-slate-900">
                    静かな時間帯
                  </p>
                  <p className="text-[11px] text-slate-500">
                    指定した時間帯（日本時間）は即時通知を送らない
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.quiet_hours_enabled}
                disabled={savingSettings}
                onClick={handleQuietHoursToggle}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition ${
                  settings.quiet_hours_enabled ? "bg-teal-600" : "bg-slate-300"
                } disabled:opacity-60`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                    settings.quiet_hours_enabled
                      ? "translate-x-6"
                      : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            {settings.quiet_hours_enabled && (
              <div className="mt-3 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">
                    開始時刻
                  </label>
                  <input
                    type="time"
                    value={settings.quiet_start}
                    onChange={(e) =>
                      handleQuietTimeChange("quiet_start", e.target.value)
                    }
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">
                    終了時刻
                  </label>
                  <input
                    type="time"
                    value={settings.quiet_end}
                    onChange={(e) =>
                      handleQuietTimeChange("quiet_end", e.target.value)
                    }
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium"
                  />
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
          <button
            type="button"
            onClick={handleLogout}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50/70 px-4 text-sm font-semibold text-rose-700 hover:bg-rose-100"
          >
            <LogOut className="h-4 w-4" />
            ログアウト
          </button>
        </section>
      </main>
    </div>
  );
}
