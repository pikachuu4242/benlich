import type { RecurrenceType, ReturnCandidate, ReturnPlan } from "@/lib/types";

const DOW_LABELS = ["日", "月", "火", "水", "木", "金", "土"] as const;

export function getTodayJst(): string {
  const now = new Date();
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 10);
}

export function getDayOfWeekFromDateStr(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function getDayOfWeekLabel(dow: number): string {
  return DOW_LABELS[dow] ?? "";
}

export function formatDateJa(dateStr: string): string {
  const [, m, d] = dateStr.split("-").map(Number);
  const dow = getDayOfWeekLabel(getDayOfWeekFromDateStr(dateStr));
  return `${m}月${d}日(${dow})`;
}

export function formatMonthDayDow(dateStr: string): string {
  const [, m, d] = dateStr.split("-").map(Number);
  const dow = getDayOfWeekLabel(getDayOfWeekFromDateStr(dateStr));
  return `${m}/${d}(${dow})`;
}

export function diffDaysBetween(fromDateStr: string, toDateStr: string): number {
  const [fy, fm, fd] = fromDateStr.split("-").map(Number);
  const [ty, tm, td] = toDateStr.split("-").map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / (1000 * 60 * 60 * 24));
}

export function getMonthRange(year: number, month: number): {
  startStr: string;
  endStr: string;
  daysInMonth: number;
  firstDow: number;
} {
  const startDt = new Date(Date.UTC(year, month - 1, 1));
  const endDt = new Date(Date.UTC(year, month, 0));
  return {
    startStr: startDt.toISOString().slice(0, 10),
    endStr: endDt.toISOString().slice(0, 10),
    daysInMonth: endDt.getUTCDate(),
    firstDow: startDt.getUTCDay(),
  };
}

export function getCurrentMonthJst(): string {
  return getTodayJst().slice(0, 7);
}

/**
 * 指定された YYYY-MM-DD（JST 日付）がその月の最終日（月末日）かどうかを判定する
 */
export function isMonthEndJst(dateStr: string): boolean {
  const nextDay = addDaysToDateStr(dateStr, 1);
  return nextDay.endsWith("-01");
}

export function clampDayOfMonthToDateStr(
  year: number,
  month: number,
  dayOfMonth: number
): string {
  const { daysInMonth } = getMonthRange(year, month);
  const clamped = Math.min(Math.max(1, dayOfMonth), daysInMonth);
  return `${year}-${String(month).padStart(2, "0")}-${String(clamped).padStart(2, "0")}`;
}

function parseTimeToMinutes(timeStr: string): number | null {
  const parts = timeStr.split(":");
  if (parts.length < 2) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

export function isInQuietHoursJst(
  quietStart: string,
  quietEnd: string,
  nowDate: Date = new Date()
): boolean {
  const startMin = parseTimeToMinutes(quietStart);
  const endMin = parseTimeToMinutes(quietEnd);
  if (startMin === null || endMin === null || startMin === endMin) {
    return false;
  }
  const jst = new Date(nowDate.getTime() + 9 * 60 * 60 * 1000);
  const nowMin = jst.getUTCHours() * 60 + jst.getUTCMinutes();

  if (startMin < endMin) {
    // 同日内（例: 13:00 〜 15:00）
    return nowMin >= startMin && nowMin < endMin;
  }
  // 日跨ぎ（例: 23:00 〜 07:00）
  return nowMin >= startMin || nowMin < endMin;
}

export function formatShortDate(dateStr: string | null): string {
  if (!dateStr) return "期限なし";
  const today = getTodayJst();
  if (dateStr === today) return "今日";
  if (dateStr === addDaysToDateStr(today, 1)) return "明日";
  if (dateStr === addDaysToDateStr(today, -1)) return "昨日";
  const [, m, d] = dateStr.split("-").map(Number);
  const dow = getDayOfWeekLabel(getDayOfWeekFromDateStr(dateStr));
  return `${m}/${d}(${dow})`;
}

export function formatDateTimeJa(isoStr: string): string {
  const dt = new Date(isoStr);
  const jst = new Date(dt.getTime() + 9 * 60 * 60 * 1000);
  const m = jst.getUTCMonth() + 1;
  const d = jst.getUTCDate();
  const hh = String(jst.getUTCHours()).padStart(2, "0");
  const mm = String(jst.getUTCMinutes()).padStart(2, "0");
  return `${m}/${d} ${hh}:${mm}`;
}

export function formatTimeShort(timeStr: string | null): string {
  if (!timeStr) return "";
  return timeStr.slice(0, 5);
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function addMonthsToDateStr(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const targetMonthIndex = m - 1 + months;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDay = new Date(
    Date.UTC(targetYear, normalizedMonth + 1, 0)
  ).getUTCDate();
  const clampedDay = Math.min(d, lastDay);
  const dt = new Date(Date.UTC(targetYear, normalizedMonth, clampedDay));
  return dt.toISOString().slice(0, 10);
}

export function calculateNextDueDate(
  currentDueDate: string | null,
  recurrenceType: RecurrenceType,
  recurrenceInterval: number | null
): string | null {
  if (recurrenceType === "none") return null;
  const today = getTodayJst();
  const base = currentDueDate && currentDueDate >= today ? currentDueDate : today;

  switch (recurrenceType) {
    case "daily":
      return addDaysToDateStr(today, 1);
    case "weekly":
      return addDaysToDateStr(base, 7);
    case "monthly":
      return addMonthsToDateStr(base, 1);
    case "interval_days":
      return addDaysToDateStr(today, Math.max(1, recurrenceInterval ?? 1));
    default:
      return null;
  }
}

export function formatReturnPlanSummary(plan: ReturnPlan | null | undefined): {
  primary: string;
  dinnerLabel: string | null;
  isUnset: boolean;
} {
  if (!plan) {
    return { primary: "未入力", dinnerLabel: null, isUnset: true };
  }
  if (plan.status === "home") {
    return {
      primary: "在宅",
      dinnerLabel:
        plan.needs_dinner === false
          ? "夕食なし"
          : plan.needs_dinner === true
            ? "夕食あり"
            : null,
      isUnset: false,
    };
  }
  if (plan.status === "no_dinner") {
    const t = formatTimeShort(plan.return_time);
    return {
      primary: t ? `${t}頃` : "夕食いらない",
      dinnerLabel: "夕食なし",
      isUnset: false,
    };
  }
  if (plan.status === "undecided") {
    return {
      primary: "未定",
      dinnerLabel:
        plan.needs_dinner === true
          ? "夕食あり"
          : plan.needs_dinner === false
            ? "夕食なし"
            : null,
      isUnset: false,
    };
  }
  const timeText = formatTimeShort(plan.return_time);
  return {
    primary: timeText ? `${timeText}頃` : "時刻指定",
    dinnerLabel:
      plan.needs_dinner === false
        ? "夕食なし"
        : plan.needs_dinner === true
          ? "夕食あり"
          : null,
    isUnset: false,
  };
}

export const DEFAULT_RETURN_CANDIDATES: ReturnCandidate[] = [
  {
    key: "home:yes",
    label: "在宅",
    sublabel: "夕食あり",
    status: "home",
    return_time: null,
    needs_dinner: true,
  },
  {
    key: "time:18:00:yes",
    label: "18時",
    sublabel: "夕食あり",
    status: "time",
    return_time: "18:00",
    needs_dinner: true,
  },
  {
    key: "time:19:00:yes",
    label: "19時",
    sublabel: "夕食あり",
    status: "time",
    return_time: "19:00",
    needs_dinner: true,
  },
  {
    key: "time:20:00:yes",
    label: "20時",
    sublabel: "夕食あり",
    status: "time",
    return_time: "20:00",
    needs_dinner: true,
  },
  {
    key: "time:21:00:yes",
    label: "21時",
    sublabel: "夕食あり",
    status: "time",
    return_time: "21:00",
    needs_dinner: true,
  },
  {
    key: "no_dinner",
    label: "夕食いらない",
    sublabel: "夕食なし",
    status: "no_dinner",
    return_time: null,
    needs_dinner: false,
  },
  {
    key: "undecided",
    label: "未定",
    sublabel: "あとで連絡",
    status: "undecided",
    return_time: null,
    needs_dinner: null,
  },
];

export function buildReturnCandidatesForWeekday(
  pastPlans: ReturnPlan[],
  targetDateStr: string
): ReturnCandidate[] {
  const targetDow = getDayOfWeekFromDateStr(targetDateStr);
  const dowLabel = getDayOfWeekLabel(targetDow);

  const counts = new Map<
    string,
    { count: number; latestDate: string; candidate: ReturnCandidate }
  >();

  for (const plan of pastPlans) {
    if (plan.plan_date === targetDateStr) continue;
    if (getDayOfWeekFromDateStr(plan.plan_date) !== targetDow) continue;
    if (plan.status === "undecided") continue;

    let key: string;
    let candidate: ReturnCandidate;

    if (plan.status === "home") {
      const dinnerYes = plan.needs_dinner !== false;
      key = `home:${dinnerYes ? "yes" : "no"}`;
      candidate = {
        key,
        label: "在宅",
        sublabel: `${dowLabel}曜の定番${dinnerYes ? "" : "・夕食なし"}`,
        status: "home",
        return_time: null,
        needs_dinner: dinnerYes,
        isFrequent: true,
      };
    } else if (plan.status === "no_dinner") {
      key = "no_dinner";
      candidate = {
        key,
        label: "夕食いらない",
        sublabel: `${dowLabel}曜の定番`,
        status: "no_dinner",
        return_time: null,
        needs_dinner: false,
        isFrequent: true,
      };
    } else {
      const hhmm = formatTimeShort(plan.return_time);
      if (!hhmm) continue;
      const dinnerYes = plan.needs_dinner !== false;
      key = `time:${hhmm}:${dinnerYes ? "yes" : "no"}`;
      const displayTime = hhmm.endsWith(":00")
        ? `${Number(hhmm.slice(0, 2))}時`
        : hhmm;
      candidate = {
        key,
        label: displayTime,
        sublabel: `${dowLabel}曜の定番${dinnerYes ? "" : "・夕食なし"}`,
        status: "time",
        return_time: hhmm,
        needs_dinner: dinnerYes,
        isFrequent: true,
      };
    }

    const existing = counts.get(key);
    if (!existing) {
      counts.set(key, { count: 1, latestDate: plan.plan_date, candidate });
    } else {
      existing.count += 1;
      if (plan.plan_date > existing.latestDate) {
        existing.latestDate = plan.plan_date;
      }
    }
  }

  let topEntry: {
    count: number;
    latestDate: string;
    candidate: ReturnCandidate;
  } | null = null;

  for (const entry of counts.values()) {
    if (
      !topEntry ||
      entry.count > topEntry.count ||
      (entry.count === topEntry.count && entry.latestDate > topEntry.latestDate)
    ) {
      topEntry = entry;
    }
  }

  if (!topEntry) {
    return DEFAULT_RETURN_CANDIDATES;
  }

  const frequentCandidate: ReturnCandidate = {
    ...topEntry.candidate,
    isFrequent: true,
    count: topEntry.count,
  };

  const rest = DEFAULT_RETURN_CANDIDATES.filter(
    (c) => c.key !== frequentCandidate.key
  );

  return [frequentCandidate, ...rest];
}
