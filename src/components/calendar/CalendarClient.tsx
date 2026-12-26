"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Edit3,
  Trash2,
  Clock,
  X,
  Lock,
  Users,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  formatDateJa,
  formatReturnPlanSummary,
  formatTimeShort,
  getMonthRange,
  getTodayJst,
} from "@/lib/date";
import { useAppSession } from "@/components/providers/AppProvider";
import {
  fetchCalendarMonth,
  fetchMyReturnHistory,
} from "@/lib/client-fetchers";
import { revalidateByPrefixes, swrKeys } from "@/lib/swr-keys";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageRetryError, PageSkeleton } from "@/components/layout/PageSkeleton";
import { ReturnPlanSheet } from "@/components/home/ReturnPlanSheet";
import type {
  CalendarEvent,
  CalendarEventScope,
  CalendarEventType,
  ReturnPlan,
} from "@/lib/types";

const EVENT_TYPE_LABELS: Record<CalendarEventType, string> = {
  absence: "不在日",
  guest: "来客",
  garbage: "ゴミ出し",
  house: "家の用事",
  other: "その他",
};

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

export function CalendarClient() {
  const { myProfile, partnerProfile, profiles } = useAppSession();
  const todayStr = getTodayJst();
  const [initY, initM] = todayStr.split("-").map(Number);

  const [year, setYear] = useState(initY);
  const [month, setMonth] = useState(initM);
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [scopeFilter, setScopeFilter] = useState<"all" | "shared" | "personal">(
    "all"
  );

  const {
    data: monthData,
    error: monthError,
    isValidating: loadingMonth,
    mutate: mutateMonth,
  } = useSWR(swrKeys.calendar(year, month), () =>
    fetchCalendarMonth(year, month)
  );

  const { data: myHistoryPlans, mutate: mutateMyReturnHistory } = useSWR(
    swrKeys.myReturnHistory(myProfile.id),
    () => fetchMyReturnHistory(myProfile.id)
  );

  // 予定モーダル
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [title, setTitle] = useState("");
  const [eventType, setEventType] = useState<CalendarEventType>("house");
  const [eventScope, setEventScope] = useState<CalendarEventScope>("shared");
  const [ownerTarget, setOwnerTarget] = useState<"house" | "me" | "partner">(
    "house"
  );
  const [eventDate, setEventDate] = useState(todayStr);
  const [endDate, setEndDate] = useState("");
  const [isAllDay, setIsAllDay] = useState(true);
  const [startTime, setStartTime] = useState("10:00");
  const [memo, setMemo] = useState("");
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // 帰宅・在宅予定シート
  const [returnSheetOpen, setReturnSheetOpen] = useState(false);

  const profileMap = useMemo(
    () => new Map(profiles.map((p) => [p.id, p.display_name])),
    [profiles]
  );

  const monthInfo = useMemo(() => getMonthRange(year, month), [year, month]);

  const cells = useMemo(() => {
    const result: (string | null)[] = [];
    for (let i = 0; i < monthInfo.firstDow; i += 1) {
      result.push(null);
    }
    const ymPrefix = `${year}-${String(month).padStart(2, "0")}`;
    for (let d = 1; d <= monthInfo.daysInMonth; d += 1) {
      result.push(`${ymPrefix}-${String(d).padStart(2, "0")}`);
    }
    return result;
  }, [year, month, monthInfo]);

  if (!monthData && monthError) {
    return <PageRetryError onRetry={() => void mutateMonth()} />;
  }

  if (!monthData) {
    return (
      <div>
        <PageHeader title="カレンダー" subtitle="共有・自分のみ" backHref="/more" />
        <PageSkeleton />
      </div>
    );
  }

  const allEvents = monthData.events;
  const monthReturnPlans = monthData.returnPlans;

  const filteredEvents = allEvents.filter((ev) => {
    if (scopeFilter === "shared") return ev.scope === "shared";
    if (scopeFilter === "personal") return ev.scope === "personal";
    return true;
  });

  function getEventStyle(ev: CalendarEvent): {
    label: string;
    dotClass: string;
    badgeClass: string;
    cardBorderClass: string;
  } {
    if (ev.scope === "personal") {
      return {
        label: "自分のみ",
        dotClass: "bg-purple-600",
        badgeClass: "bg-purple-100 text-purple-800",
        cardBorderClass: "border-purple-200 bg-purple-50/30",
      };
    }
    if (!ev.owner_id) {
      return {
        label: "家（共通）",
        dotClass: "bg-emerald-600",
        badgeClass: "bg-emerald-100 text-emerald-800",
        cardBorderClass: "border-emerald-200/80 bg-emerald-50/20",
      };
    }
    if (ev.owner_id === myProfile.id) {
      return {
        label: myProfile.display_name,
        dotClass: "bg-sky-600",
        badgeClass: "bg-sky-100 text-sky-800",
        cardBorderClass: "border-sky-200/80 bg-sky-50/25",
      };
    }
    return {
      label: profileMap.get(ev.owner_id) ?? "相手",
      dotClass: "bg-orange-500",
      badgeClass: "bg-orange-100 text-orange-800",
      cardBorderClass: "border-orange-200/80 bg-orange-50/25",
    };
  }

  function moveMonth(delta: number) {
    let nextMonth = month + delta;
    let nextYear = year;
    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    } else if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    }
    setYear(nextYear);
    setMonth(nextMonth);
    const firstDay = `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`;
    setSelectedDate(
      todayStr.startsWith(`${nextYear}-${String(nextMonth).padStart(2, "0")}`)
        ? todayStr
        : firstDay
    );
  }

  function goToToday() {
    const [ty, tm] = todayStr.split("-").map(Number);
    setYear(ty);
    setMonth(tm);
    setSelectedDate(todayStr);
  }

  function getEventsForDate(dateStr: string): CalendarEvent[] {
    return filteredEvents.filter((ev) => {
      const evEnd = ev.end_date ?? ev.event_date;
      return ev.event_date <= dateStr && dateStr <= evEnd;
    });
  }

  function getReturnPlansForDate(dateStr: string): ReturnPlan[] {
    return monthReturnPlans.filter((rp) => rp.plan_date === dateStr);
  }

  const selectedEvents = getEventsForDate(selectedDate);
  const selectedReturnPlans = getReturnPlansForDate(selectedDate);
  const mySelectedReturn =
    selectedReturnPlans.find((rp) => rp.user_id === myProfile.id) ?? null;
  const partnerSelectedReturn = partnerProfile
    ? (selectedReturnPlans.find((rp) => rp.user_id === partnerProfile.id) ??
      null)
    : null;

  function openNewEventModal() {
    setEditingEvent(null);
    setTitle("");
    setEventType("house");
    setEventScope(scopeFilter === "personal" ? "personal" : "shared");
    setOwnerTarget("house");
    setEventDate(selectedDate);
    setEndDate("");
    setIsAllDay(true);
    setStartTime("10:00");
    setMemo("");
    setEventModalOpen(true);
  }

  function openEditEventModal(ev: CalendarEvent) {
    setEditingEvent(ev);
    setTitle(ev.title);
    setEventType(ev.event_type);
    setEventScope(ev.scope);
    if (ev.scope === "personal") {
      setOwnerTarget("me");
    } else if (!ev.owner_id) {
      setOwnerTarget("house");
    } else if (ev.owner_id === myProfile.id) {
      setOwnerTarget("me");
    } else {
      setOwnerTarget("partner");
    }
    setEventDate(ev.event_date);
    setEndDate(ev.end_date ?? "");
    setIsAllDay(ev.is_all_day);
    setStartTime(formatTimeShort(ev.start_time) || "10:00");
    setMemo(ev.memo ?? "");
    setEventModalOpen(true);
  }

  // 他人が作成した共有予定は非公開（personal）へ変更させない（DB トリガーと二重保護）
  const canSwitchToPersonal =
    !editingEvent ||
    editingEvent.scope === "personal" ||
    editingEvent.created_by === myProfile.id;

  async function handleSaveEvent(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    if (endDate && endDate < eventDate) {
      setToast("終了日は開始日以降を指定してください。");
      return;
    }

    const effectiveScope: CalendarEventScope =
      eventScope === "personal" && !canSwitchToPersonal ? "shared" : eventScope;

    const resolvedOwnerId: string | null =
      effectiveScope === "personal"
        ? myProfile.id
        : ownerTarget === "house"
          ? null
          : ownerTarget === "me"
            ? myProfile.id
            : (partnerProfile?.id ?? null);

    setSaving(true);
    try {
      const supabase = createClient();
      const basePayload = {
        title: trimmed,
        event_type: eventType,
        scope: effectiveScope,
        owner_id: resolvedOwnerId,
        event_date: eventDate,
        end_date: endDate || null,
        is_all_day: isAllDay,
        start_time: isAllDay ? null : startTime || null,
        memo: memo.trim(),
        updated_by: myProfile.id,
      };

      if (editingEvent) {
        const { data, error } = await supabase
          .from("calendar_events")
          .update(basePayload)
          .eq("id", editingEvent.id)
          .select("*")
          .single();

        if (error || !data) {
          setToast("予定の更新に失敗しました。");
          return;
        }
        const updated = data as CalendarEvent;
        void mutateMonth(
          (prev) =>
            prev
              ? {
                  ...prev,
                  events: prev.events.map((ev) =>
                    ev.id === updated.id ? updated : ev
                  ),
                }
              : prev,
          { revalidate: false }
        );
        void revalidateByPrefixes(["calendar:"]);
        setToast(`「${updated.title}」を更新しました`);
      } else {
        // 新規作成時は必ず created_by: myProfile.id をセット
        const { data, error } = await supabase
          .from("calendar_events")
          .insert({
            ...basePayload,
            created_by: myProfile.id,
          })
          .select("*")
          .single();

        if (error || !data) {
          setToast("予定の登録に失敗しました。");
          return;
        }
        const created = data as CalendarEvent;
        void mutateMonth(
          (prev) =>
            prev ? { ...prev, events: [...prev.events, created] } : prev,
          { revalidate: false }
        );
        void revalidateByPrefixes(["calendar:"]);
        setToast(`「${created.title}」を登録しました`);
      }

      setEventModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteEvent(ev: CalendarEvent) {
    if (!window.confirm(`「${ev.title}」を削除しますか？`)) return;
    const snapshot = monthData;
    void mutateMonth(
      (prev) =>
        prev
          ? { ...prev, events: prev.events.filter((item) => item.id !== ev.id) }
          : prev,
      { revalidate: false }
    );
    const supabase = createClient();
    const { error } = await supabase
      .from("calendar_events")
      .delete()
      .eq("id", ev.id);
    if (error) {
      void mutateMonth(snapshot, { revalidate: false });
      setToast("削除に失敗しました。");
      return;
    }
    void revalidateByPrefixes(["calendar:"]);
    setToast(`「${ev.title}」を削除しました`);
  }

  const myReturnSummary = formatReturnPlanSummary(mySelectedReturn);
  const partnerReturnSummary = formatReturnPlanSummary(partnerSelectedReturn);

  return (
    <div>
      <PageHeader
        title="カレンダー"
        subtitle="共有予定・自分のみ（非公開）・帰宅予定"
        backHref="/more"
        action={
          <button
            type="button"
            onClick={openNewEventModal}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            予定追加
          </button>
        }
      />

      <main className="mx-auto max-w-lg space-y-4 px-4 py-4">
        {toast && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-900 px-4 py-3 text-xs text-white shadow-md">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-300"
            >
              閉じる
            </button>
          </div>
        )}

        {/* 簡易フィルタ（すべて / 共有 / 自分のみ） */}
        <div className="grid grid-cols-3 rounded-2xl bg-slate-200/70 p-1">
          {(
            [
              { key: "all", label: "すべて" },
              { key: "shared", label: "共有" },
              { key: "personal", label: "自分のみ" },
            ] as const
          ).map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setScopeFilter(f.key)}
              className={`min-h-[36px] rounded-xl text-xs font-semibold transition ${
                scopeFilter === f.key
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* 月間カレンダー */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs">
          <div className="flex items-center justify-between pb-3">
            <button
              type="button"
              onClick={() => moveMonth(-1)}
              aria-label="前の月"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                {year}年{month}月
              </h2>
              <button
                type="button"
                onClick={goToToday}
                className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
              >
                今日
              </button>
            </div>
            <button
              type="button"
              onClick={() => moveMonth(1)}
              aria-label="次の月"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold">
            {WEEKDAYS.map((w, idx) => (
              <div
                key={w}
                className={
                  idx === 0
                    ? "text-rose-500"
                    : idx === 6
                      ? "text-sky-600"
                      : "text-slate-500"
                }
              >
                {w}
              </div>
            ))}
          </div>

          <div
            className={`mt-1.5 grid grid-cols-7 gap-1 ${
              loadingMonth ? "opacity-80" : ""
            }`}
          >
            {cells.map((dateStr, idx) => {
              if (!dateStr) {
                return <div key={`empty-${idx}`} className="h-12" />;
              }
              const dayNum = Number(dateStr.slice(8, 10));
              const isToday = dateStr === todayStr;
              const isSelected = dateStr === selectedDate;
              const dayEvents = getEventsForDate(dateStr);
              const dayReturns = getReturnPlansForDate(dateStr);

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => setSelectedDate(dateStr)}
                  className={`flex h-12 flex-col items-center justify-start rounded-xl border p-1 transition ${
                    isSelected
                      ? "border-teal-600 bg-teal-50/90"
                      : isToday
                        ? "border-teal-300 bg-white"
                        : "border-transparent hover:bg-slate-50"
                  }`}
                >
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                      isToday
                        ? "bg-teal-700 text-white"
                        : isSelected
                          ? "text-teal-900"
                          : "text-slate-800"
                    }`}
                  >
                    {dayNum}
                  </span>
                  <div className="mt-0.5 flex items-center gap-0.5">
                    {dayEvents.slice(0, 3).map((ev) => (
                      <span
                        key={ev.id}
                        className={`h-1.5 w-1.5 rounded-full ${getEventStyle(ev).dotClass}`}
                      />
                    ))}
                    {dayReturns.length > 0 && (
                      <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* 凡例 */}
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-2.5 text-[10px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-600" />
              家（共通）
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-sky-600" />
              {myProfile.display_name}（共有）
            </span>
            {partnerProfile && (
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-orange-500" />
                {partnerProfile.display_name}（共有）
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-purple-600" />
              自分のみ
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-slate-400" />
              帰宅予定
            </span>
          </div>
        </section>

        {/* 選択日の詳細 */}
        <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              {formatDateJa(selectedDate)}
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setReturnSheetOpen(true)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Clock className="h-3.5 w-3.5 text-teal-700" />
                帰宅・在宅
              </button>
              <button
                type="button"
                onClick={openNewEventModal}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-xl bg-teal-50 px-2.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
              >
                <Plus className="h-3.5 w-3.5" />
                予定追加
              </button>
            </div>
          </div>

          {/* 2人の帰宅・在宅予定 */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-slate-50 p-2.5">
              <p className="text-[11px] font-medium text-slate-500">
                {myProfile.display_name}（自分）
              </p>
              <p
                className={`mt-0.5 text-sm font-bold ${
                  mySelectedReturn?.status === "home"
                    ? "text-emerald-800"
                    : "text-slate-900"
                }`}
              >
                {myReturnSummary.primary}
              </p>
              {myReturnSummary.dinnerLabel && (
                <span className="mt-0.5 inline-block text-[11px] text-slate-600">
                  {myReturnSummary.dinnerLabel}
                </span>
              )}
              {mySelectedReturn?.note && (
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {mySelectedReturn.note}
                </p>
              )}
            </div>

            <div className="rounded-xl bg-slate-50 p-2.5">
              <p className="text-[11px] font-medium text-slate-500">
                {partnerProfile ? partnerProfile.display_name : "相手（未登録）"}
              </p>
              {!partnerProfile ? (
                <p className="mt-0.5 text-sm font-semibold text-slate-400">
                  未登録
                </p>
              ) : (
                <>
                  <p
                    className={`mt-0.5 text-sm font-bold ${
                      partnerSelectedReturn?.status === "home"
                        ? "text-emerald-800"
                        : "text-slate-900"
                    }`}
                  >
                    {partnerReturnSummary.primary}
                  </p>
                  {partnerReturnSummary.dinnerLabel && (
                    <span className="mt-0.5 inline-block text-[11px] text-slate-600">
                      {partnerReturnSummary.dinnerLabel}
                    </span>
                  )}
                  {partnerSelectedReturn?.note && (
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {partnerSelectedReturn.note}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>

          {/* 予定一覧 */}
          <div className="border-t border-slate-100 pt-3">
            <p className="text-xs font-bold text-slate-600">この日の予定</p>
            {selectedEvents.length === 0 ? (
              <p className="mt-2 text-xs text-slate-400">
                この日の予定はありません
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {selectedEvents.map((ev) => {
                  const style = getEventStyle(ev);
                  return (
                    <li
                      key={ev.id}
                      className={`flex items-start justify-between gap-2 rounded-xl border p-3 ${style.cardBorderClass}`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 text-[10px] font-bold ${style.badgeClass}`}
                          >
                            {ev.scope === "personal" && (
                              <Lock className="h-2.5 w-2.5" />
                            )}
                            {style.label}
                          </span>
                          <span className="rounded-md bg-white/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200/70">
                            {EVENT_TYPE_LABELS[ev.event_type]}
                          </span>
                          <span className="text-sm font-bold text-slate-900">
                            {ev.title}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          {ev.is_all_day
                            ? "終日"
                            : formatTimeShort(ev.start_time) || "時刻未定"}
                          {ev.end_date && ev.end_date !== ev.event_date
                            ? `（${ev.event_date} 〜 ${ev.end_date}）`
                            : ""}
                        </p>
                        {ev.memo && (
                          <p className="mt-1 text-xs text-slate-600">
                            {ev.memo}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => openEditEventModal(ev)}
                          aria-label="編集"
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEvent(ev)}
                          aria-label="削除"
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </main>

      {/* 予定 作成・編集モーダル */}
      {eventModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center"
          onClick={() => setEventModalOpen(false)}
        >
          <div
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 pb-8 shadow-xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingEvent ? "予定を編集" : "予定を追加"}
              </h2>
              <button
                type="button"
                onClick={() => setEventModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEvent} className="mt-4 space-y-4">
              {/* 公開範囲（共有 / 自分のみ） */}
              <div>
                <label className="block text-xs font-medium text-slate-600">
                  公開範囲
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEventScope("shared")}
                    className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold ${
                      eventScope === "shared"
                        ? "border-teal-600 bg-teal-50 text-teal-800"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    <Users className="h-4 w-4" />
                    共有（2人に表示）
                  </button>
                  <button
                    type="button"
                    disabled={!canSwitchToPersonal}
                    onClick={() => {
                      if (canSwitchToPersonal) {
                        setEventScope("personal");
                        setOwnerTarget("me");
                      }
                    }}
                    className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 ${
                      eventScope === "personal"
                        ? "border-purple-600 bg-purple-600 text-white"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    <Lock className="h-4 w-4" />
                    自分のみ（非公開）
                  </button>
                </div>
                {!canSwitchToPersonal && (
                  <p className="mt-1 text-[11px] text-slate-400">
                    ※ 相手が作成した共有予定は「自分のみ」へ変更できません。
                  </p>
                )}
                {eventScope === "personal" && (
                  <p className="mt-1 text-[11px] text-purple-700">
                    ※ 自分のみ予定は相手からは完全に見えません。
                  </p>
                )}
              </div>

              {/* 対象（共有のときのみ表示） */}
              {eventScope === "shared" && (
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    対象（色分け表示）
                  </label>
                  <div
                    className={`mt-1.5 grid gap-2 ${
                      partnerProfile ? "grid-cols-3" : "grid-cols-2"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setOwnerTarget("house")}
                      className={`min-h-[40px] rounded-xl border text-xs font-semibold ${
                        ownerTarget === "house"
                          ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                          : "border-slate-200 bg-white text-slate-600"
                      }`}
                    >
                      家（共通）
                    </button>
                    <button
                      type="button"
                      onClick={() => setOwnerTarget("me")}
                      className={`min-h-[40px] rounded-xl border text-xs font-semibold ${
                        ownerTarget === "me"
                          ? "border-sky-600 bg-sky-50 text-sky-800"
                          : "border-slate-200 bg-white text-slate-600"
                      }`}
                    >
                      {myProfile.display_name}（自分）
                    </button>
                    {partnerProfile && (
                      <button
                        type="button"
                        onClick={() => setOwnerTarget("partner")}
                        className={`min-h-[40px] rounded-xl border text-xs font-semibold ${
                          ownerTarget === "partner"
                            ? "border-orange-500 bg-orange-50 text-orange-800"
                            : "border-slate-200 bg-white text-slate-600"
                        }`}
                      >
                        {partnerProfile.display_name}
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600">
                  種別
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {(Object.keys(EVENT_TYPE_LABELS) as CalendarEventType[]).map(
                    (typeKey) => (
                      <button
                        key={typeKey}
                        type="button"
                        onClick={() => setEventType(typeKey)}
                        className={`min-h-[36px] rounded-xl border px-3 text-xs font-semibold ${
                          eventType === typeKey
                            ? "border-teal-600 bg-teal-50 text-teal-800"
                            : "border-slate-200 bg-white text-slate-600"
                        }`}
                      >
                        {EVENT_TYPE_LABELS[typeKey]}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600">
                  タイトル <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={100}
                  required
                  placeholder="例: 粗大ゴミ回収、友人来客、歯医者"
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    開始日
                  </label>
                  <input
                    type="date"
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    required
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    終了日（複数日のみ）
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    min={eventDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5">
                <span className="text-xs font-medium text-slate-700">終日</span>
                <input
                  type="checkbox"
                  checked={isAllDay}
                  onChange={(e) => setIsAllDay(e.target.checked)}
                  className="h-5 w-5 accent-teal-700"
                />
              </div>

              {!isAllDay && (
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    開始時刻
                  </label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600">
                  メモ（任意）
                </label>
                <textarea
                  rows={2}
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  maxLength={200}
                  placeholder="詳細や準備することなど"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="min-h-[48px] w-full rounded-2xl bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {saving
                  ? "保存中..."
                  : editingEvent
                    ? "変更を保存"
                    : "予定を登録"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 選択日の帰宅・在宅予定入力シート */}
      <ReturnPlanSheet
        open={returnSheetOpen}
        onClose={() => setReturnSheetOpen(false)}
        todayStr={todayStr}
        initialDate={selectedDate}
        myProfile={myProfile}
        myPlans={myHistoryPlans ?? []}
        onSaved={(saved, planDate) => {
          void mutateMonth(
            (prev) => {
              if (!prev) return prev;
              const filtered = prev.returnPlans.filter(
                (p) =>
                  !(p.user_id === myProfile.id && p.plan_date === planDate)
              );
              return {
                ...prev,
                returnPlans: saved ? [saved, ...filtered] : filtered,
              };
            },
            { revalidate: false }
          );
          void mutateMyReturnHistory(
            (prev) => {
              const list = (prev ?? []).filter((p) => p.plan_date !== planDate);
              return saved ? [saved, ...list] : list;
            },
            { revalidate: false }
          );
          void revalidateByPrefixes(["home:"]);
          setToast(saved ? "予定を更新しました" : "予定を取り消しました");
        }}
      />
    </div>
  );
}
