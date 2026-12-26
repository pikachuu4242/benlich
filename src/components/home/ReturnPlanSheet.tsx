"use client";

import { useEffect, useMemo, useState } from "react";
import { X, Sparkles, Clock, Trash2, Calendar, Home } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  addDaysToDateStr,
  buildReturnCandidatesForWeekday,
  formatDateJa,
  formatMonthDayDow,
  formatReturnPlanSummary,
  formatTimeShort,
} from "@/lib/date";
import { notifyPartner } from "@/lib/push/client";
import type {
  Profile,
  ReturnCandidate,
  ReturnPlan,
  ReturnPlanStatus,
} from "@/lib/types";

interface ReturnPlanSheetProps {
  open: boolean;
  onClose: () => void;
  todayStr: string;
  initialDate?: string;
  myProfile: Profile;
  myPlans: ReturnPlan[];
  onSaved: (plan: ReturnPlan | null, planDate: string) => void;
}

export function ReturnPlanSheet({
  open,
  onClose,
  todayStr,
  initialDate,
  myProfile,
  myPlans,
  onSaved,
}: ReturnPlanSheetProps) {
  const tomorrowStr = useMemo(
    () => addDaysToDateStr(todayStr, 1),
    [todayStr]
  );

  const [selectedDate, setSelectedDate] = useState<string>(
    initialDate ?? todayStr
  );
  const [dateMode, setDateMode] = useState<"today" | "tomorrow" | "custom">(
    "today"
  );

  useEffect(() => {
    if (!open) return;
    const target = initialDate ?? todayStr;
    setSelectedDate(target);
    if (target === todayStr) {
      setDateMode("today");
    } else if (target === tomorrowStr) {
      setDateMode("tomorrow");
    } else {
      setDateMode("custom");
    }
  }, [open, initialDate, todayStr, tomorrowStr]);

  const currentPlan = useMemo(
    () => myPlans.find((p) => p.plan_date === selectedDate) ?? null,
    [myPlans, selectedDate]
  );

  const candidates = useMemo(
    () => buildReturnCandidatesForWeekday(myPlans, selectedDate),
    [myPlans, selectedDate]
  );

  const [homeNeedsDinner, setHomeNeedsDinner] = useState<boolean>(true);
  const [customTime, setCustomTime] = useState<string>("19:30");
  const [customNeedsDinner, setCustomNeedsDinner] = useState<boolean>(true);
  const [note, setNote] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setHomeNeedsDinner(
      currentPlan?.status === "home" ? currentPlan.needs_dinner !== false : true
    );
    setCustomTime(formatTimeShort(currentPlan?.return_time ?? null) || "19:30");
    setCustomNeedsDinner(currentPlan?.needs_dinner ?? true);
    setNote(currentPlan?.note ?? "");
  }, [open, selectedDate, currentPlan]);

  if (!open) return null;

  async function savePlan(payload: {
    status: ReturnPlanStatus;
    return_time: string | null;
    needs_dinner: boolean | null;
    note: string;
  }) {
    setSaving(true);
    setError(null);
    try {
      const supabase = createClient();
      const normalizedReturnTime =
        payload.status === "time" ? payload.return_time : null;

      const { data, error: upsertError } = await supabase
        .from("return_plans")
        .upsert(
          {
            user_id: myProfile.id,
            plan_date: selectedDate,
            status: payload.status,
            return_time: normalizedReturnTime,
            needs_dinner: payload.needs_dinner,
            note: payload.note.trim(),
            updated_by: myProfile.id,
          },
          { onConflict: "user_id,plan_date" }
        )
        .select("*")
        .single();

      if (upsertError || !data) {
        setError("保存に失敗しました。もう一度お試しください。");
        setSaving(false);
        return;
      }

      const saved = data as ReturnPlan;
      const summary = formatReturnPlanSummary(saved);
      const datePrefix =
        selectedDate === todayStr
          ? `今日 ${formatMonthDayDow(selectedDate)}`
          : selectedDate === tomorrowStr
            ? `明日 ${formatMonthDayDow(selectedDate)}`
            : formatMonthDayDow(selectedDate);

      const notifyBody =
        saved.status === "home"
          ? `${datePrefix} の予定を「在宅${
              summary.dinnerLabel ? `（${summary.dinnerLabel}）` : ""
            }」に変更しました${saved.note ? `「${saved.note}」` : ""}`
          : `${datePrefix}: ${[
              summary.primary,
              summary.dinnerLabel ? `(${summary.dinnerLabel})` : "",
              saved.note ? `「${saved.note}」` : "",
            ]
              .filter(Boolean)
              .join(" ")}`;

      void notifyPartner({
        event: "return_change",
        summary: notifyBody,
        url: selectedDate === todayStr ? "/" : "/calendar",
      });

      onSaved(saved, selectedDate);
      onClose();
    } catch {
      setError("通信エラーが発生しました。");
    } finally {
      setSaving(false);
    }
  }

  async function handleSelectCandidate(candidate: ReturnCandidate) {
    await savePlan({
      status: candidate.status,
      return_time: candidate.status === "time" ? candidate.return_time : null,
      needs_dinner: candidate.needs_dinner,
      note,
    });
  }

  async function handleSaveHome() {
    await savePlan({
      status: "home",
      return_time: null,
      needs_dinner: homeNeedsDinner,
      note,
    });
  }

  async function handleCustomSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!customTime) {
      setError("時刻を入力してください。");
      return;
    }
    await savePlan({
      status: "time",
      return_time: customTime,
      needs_dinner: customNeedsDinner,
      note,
    });
  }

  async function handleDelete() {
    if (!currentPlan) return;
    setSaving(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: deleteError } = await supabase
        .from("return_plans")
        .delete()
        .eq("id", currentPlan.id);

      if (deleteError) {
        setError("取り消しに失敗しました。");
        setSaving(false);
        return;
      }
      onSaved(null, selectedDate);
      onClose();
    } catch {
      setError("通信エラーが発生しました。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center"
      onClick={onClose}
    >
      <div
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 pb-8 shadow-xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              帰宅・在宅・夕食予定を入力
            </h2>
            <p className="text-xs text-slate-500">
              {formatDateJa(selectedDate)} ・ {myProfile.display_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 対象日の切り替え（今日 / 明日 / 日付指定） */}
        <div className="mt-3.5">
          <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setDateMode("today");
                setSelectedDate(todayStr);
              }}
              className={`min-h-[38px] rounded-xl text-xs font-semibold transition ${
                dateMode === "today"
                  ? "bg-white text-teal-800 shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              今日
            </button>
            <button
              type="button"
              onClick={() => {
                setDateMode("tomorrow");
                setSelectedDate(tomorrowStr);
              }}
              className={`min-h-[38px] rounded-xl text-xs font-semibold transition ${
                dateMode === "tomorrow"
                  ? "bg-white text-teal-800 shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              明日
            </button>
            <button
              type="button"
              onClick={() => {
                setDateMode("custom");
                if (selectedDate === todayStr || selectedDate === tomorrowStr) {
                  setSelectedDate(addDaysToDateStr(todayStr, 2));
                }
              }}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl text-xs font-semibold transition ${
                dateMode === "custom"
                  ? "bg-white text-teal-800 shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              <Calendar className="h-3.5 w-3.5" />
              日付指定
            </button>
          </div>

          {dateMode === "custom" && (
            <div className="mt-2">
              <input
                type="date"
                value={selectedDate}
                min={todayStr}
                onChange={(e) => {
                  if (e.target.value) setSelectedDate(e.target.value);
                }}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          )}
        </div>

        {error && (
          <div className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        {/* メモ欄 */}
        <div className="mt-4">
          <label className="block text-xs font-medium text-slate-600">
            ひとことメモ（任意）
          </label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={80}
            placeholder="例: リモートワーク / 駅でパン買って帰る"
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
          />
        </div>

        {/* ワンタップ候補（選択日の曜日最頻値を先頭に表示） */}
        <div className="mt-4">
          <p className="text-xs font-medium text-slate-600">
            ワンタップで登録（変更すると相手へ通知）
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2.5">
            {candidates.map((c) => (
              <button
                key={c.key}
                type="button"
                disabled={saving}
                onClick={() => handleSelectCandidate(c)}
                className={`flex min-h-[56px] flex-col items-start justify-center rounded-2xl border px-3.5 py-2.5 text-left transition active:scale-[0.98] disabled:opacity-60 ${
                  c.isFrequent
                    ? "col-span-2 border-teal-500 bg-teal-50/70 text-teal-950"
                    : "border-slate-200 bg-white text-slate-900 hover:border-teal-300"
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-base font-bold">{c.label}</span>
                  {c.isFrequent && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-teal-700 px-2 py-0.5 text-[10px] font-semibold text-white">
                      <Sparkles className="h-3 w-3" />
                      {c.sublabel}
                    </span>
                  )}
                </div>
                {!c.isFrequent && c.sublabel && (
                  <span className="mt-0.5 text-[11px] text-slate-500">
                    {c.sublabel}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* 在宅（夕食あり/なし切替・時刻不要） */}
        <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
              <Home className="h-4 w-4 text-emerald-700" />
              <span>在宅で登録（時刻不要）</span>
            </div>
            <div className="flex rounded-xl border border-emerald-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setHomeNeedsDinner(true)}
                className={`min-h-[32px] rounded-lg px-2.5 text-xs font-semibold transition ${
                  homeNeedsDinner
                    ? "bg-emerald-700 text-white"
                    : "text-slate-600"
                }`}
              >
                夕食あり
              </button>
              <button
                type="button"
                onClick={() => setHomeNeedsDinner(false)}
                className={`min-h-[32px] rounded-lg px-2.5 text-xs font-semibold transition ${
                  !homeNeedsDinner
                    ? "bg-slate-800 text-white"
                    : "text-slate-600"
                }`}
              >
                夕食なし
              </button>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveHome}
            className="mt-2.5 min-h-[42px] w-full rounded-xl bg-emerald-700 px-4 text-xs font-semibold text-white transition active:scale-[0.99] hover:bg-emerald-800 disabled:opacity-60"
          >
            {saving
              ? "保存中..."
              : `在宅（${homeNeedsDinner ? "夕食あり" : "夕食なし"}）で登録`}
          </button>
        </div>

        {/* 手入力（任意時刻） */}
        <form
          onSubmit={handleCustomSubmit}
          className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Clock className="h-4 w-4 text-teal-700" />
            <span>任意の時刻を手入力</span>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
            <input
              type="time"
              value={customTime}
              onChange={(e) => setCustomTime(e.target.value)}
              className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            <div className="flex rounded-xl border border-slate-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setCustomNeedsDinner(true)}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition ${
                  customNeedsDinner
                    ? "bg-teal-700 text-white"
                    : "text-slate-600"
                }`}
              >
                夕食いる
              </button>
              <button
                type="button"
                onClick={() => setCustomNeedsDinner(false)}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition ${
                  !customNeedsDinner
                    ? "bg-slate-800 text-white"
                    : "text-slate-600"
                }`}
              >
                いらない
              </button>
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="mt-3 min-h-[44px] w-full rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition active:scale-[0.99] hover:bg-teal-800 disabled:opacity-60"
          >
            {saving ? "保存中..." : "この時刻で登録"}
          </button>
        </form>

        {currentPlan && (
          <button
            type="button"
            disabled={saving}
            onClick={handleDelete}
            className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-60"
          >
            <Trash2 className="h-4 w-4" />
            {formatMonthDayDow(selectedDate)} の入力を取り消す
          </button>
        )}
      </div>
    </div>
  );
}
