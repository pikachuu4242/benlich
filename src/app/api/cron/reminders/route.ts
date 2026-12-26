import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyBearerSecret } from "@/lib/auth/bearer";
import { computeSettlementSummary, formatYen } from "@/lib/budget";
import {
  addDaysToDateStr,
  getTodayJst,
  isInQuietHoursJst,
  isMonthEndJst,
} from "@/lib/date";
import { isExpiringSoonOrExpired } from "@/lib/inventory";
import { sendPushToUser, type PushMessagePayload } from "@/lib/push/webpush";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  Chore,
  InventoryItem,
  NotificationSettings,
  Profile,
  Transaction,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

const REMINDER_BODY_SCHEMA = z.object({
  slot: z.enum(["morning", "evening", "month_end", "keepalive"]),
});

type ReminderSlot = z.infer<typeof REMINDER_BODY_SCHEMA>["slot"];
type DispatchSlot = Exclude<ReminderSlot, "keepalive">;

function jsonResponse(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

function summarizeNames(names: string[], maxDisplay = 2): string {
  const unique = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)));
  if (unique.length === 0) return "";
  const head = unique.slice(0, maxDisplay).join("・");
  return unique.length > maxDisplay ? `${head} ほか` : head;
}

interface ResolvedUserReminderSettings {
  remind_morning: boolean;
  remind_evening: boolean;
  remind_month_end: boolean;
  quiet_hours_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
}

function resolveUserSettings(
  raw: Partial<NotificationSettings> | undefined
): ResolvedUserReminderSettings {
  return {
    remind_morning: raw?.remind_morning ?? true,
    remind_evening: raw?.remind_evening ?? true,
    remind_month_end: raw?.remind_month_end ?? true,
    quiet_hours_enabled: raw?.quiet_hours_enabled ?? false,
    quiet_start: raw?.quiet_start ?? "23:00",
    quiet_end: raw?.quiet_end ?? "07:00",
  };
}

export async function POST(request: Request) {
  if (!verifyBearerSecret(request, process.env.GAS_API_SECRET)) {
    return jsonResponse(401, { ok: false, error: "Unauthorized" });
  }

  let rawBody: unknown;
  try {
    const text = await request.text();
    if (!text.trim()) {
      return jsonResponse(400, { ok: false, error: "Request body is required" });
    }
    rawBody = JSON.parse(text);
  } catch {
    return jsonResponse(400, { ok: false, error: "Invalid JSON body" });
  }

  const parsed = REMINDER_BODY_SCHEMA.safeParse(rawBody);
  if (!parsed.success) {
    return jsonResponse(400, { ok: false, error: "Invalid slot" });
  }

  const slot = parsed.data.slot;
  const todayStr = getTodayJst();

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return jsonResponse(500, { ok: false, error: "Storage is not configured" });
  }

  // 1) Supabase スリープ防止用軽量クエリ
  if (slot === "keepalive") {
    const { error } = await admin
      .from("allowed_users")
      .select("email", { count: "exact", head: true });

    if (error) {
      return jsonResponse(500, {
        ok: false,
        slot,
        jst_date: todayStr,
        error: "Database check failed",
      });
    }

    return jsonResponse(200, {
      ok: true,
      slot,
      jst_date: todayStr,
      db: "ok",
    });
  }

  // 2) 月末リマインドはサーバー側で JST 月末日判定を行い、月末以外は即スキップ
  if (slot === "month_end" && !isMonthEndJst(todayStr)) {
    return jsonResponse(200, {
      ok: true,
      slot,
      jst_date: todayStr,
      skipped: "not_month_end",
    });
  }

  // 3) 許可ユーザー・通知設定・購読有無を取得
  const [allowedRes, profilesRes, settingsRes, subsRes] = await Promise.all([
    admin.from("allowed_users").select("email"),
    admin.from("profiles").select("id, email"),
    admin
      .from("notification_settings")
      .select(
        "user_id, remind_morning, remind_evening, remind_month_end, quiet_hours_enabled, quiet_start, quiet_end"
      ),
    admin.from("push_subscriptions").select("user_id"),
  ]);

  if (
    allowedRes.error ||
    profilesRes.error ||
    settingsRes.error ||
    subsRes.error
  ) {
    return jsonResponse(500, {
      ok: false,
      slot,
      jst_date: todayStr,
      error: "Failed to load user state",
    });
  }

  const allowedEmailSet = new Set(
    ((allowedRes.data ?? []) as { email: string }[]).map((row) =>
      row.email.trim().toLowerCase()
    )
  );
  const allowedUsers = (
    (profilesRes.data ?? []) as Pick<Profile, "id" | "email">[]
  ).filter((p) => allowedEmailSet.has(p.email.trim().toLowerCase()));

  const settingsMap = new Map(
    ((settingsRes.data ?? []) as Partial<NotificationSettings>[]).map((s) => [
      s.user_id ?? "",
      s,
    ])
  );
  const subscribedUserIds = new Set(
    ((subsRes.data ?? []) as { user_id: string }[]).map((s) => s.user_id)
  );

  // 月末リマインドは相手未登録（2名未満）なら即スキップ
  if (slot === "month_end" && allowedUsers.length < 2) {
    return jsonResponse(200, {
      ok: true,
      slot,
      jst_date: todayStr,
      skipped: "partner_not_registered",
    });
  }

  // 4) スロット別の対象データを一括取得（個人口座・個人費は一切参照しない）
  const tomorrowStr = addDaysToDateStr(todayStr, 1);
  let todayReturnUserIds = new Set<string>();
  let expiringItems: Pick<
    InventoryItem,
    "id" | "name" | "quantity_mode" | "quantity" | "stock_level" | "expires_on"
  >[] = [];
  let dueChores: Pick<Chore, "id" | "title" | "assignee_id" | "due_date">[] = [];
  let unsettledShared: Pick<
    Transaction,
    "user_id" | "scope" | "type" | "amount" | "payer_ratio" | "settlement_id"
  >[] = [];

  if (slot === "morning") {
    const [returnRes, inventoryRes, choresRes] = await Promise.all([
      admin
        .from("return_plans")
        .select("user_id")
        .eq("plan_date", todayStr),
      admin
        .from("inventory_items")
        .select(
          "id, name, quantity_mode, quantity, stock_level, expires_on"
        )
        .not("expires_on", "is", null)
        .lte("expires_on", tomorrowStr)
        .order("expires_on", { ascending: true })
        .limit(50),
      admin
        .from("chores")
        .select("id, title, assignee_id, due_date")
        .eq("status", "open")
        .not("due_date", "is", null)
        .lte("due_date", todayStr)
        .order("due_date", { ascending: true })
        .limit(50),
    ]);

    if (returnRes.error || inventoryRes.error || choresRes.error) {
      return jsonResponse(500, {
        ok: false,
        slot,
        jst_date: todayStr,
        error: "Failed to load morning reminder data",
      });
    }

    todayReturnUserIds = new Set(
      ((returnRes.data ?? []) as { user_id: string }[]).map((r) => r.user_id)
    );
    expiringItems = (
      (inventoryRes.data ?? []) as typeof expiringItems
    ).filter((item) => isExpiringSoonOrExpired(item, todayStr));
    dueChores = (choresRes.data ?? []) as typeof dueChores;
  } else if (slot === "evening") {
    const { data, error } = await admin
      .from("return_plans")
      .select("user_id")
      .eq("plan_date", todayStr);

    if (error) {
      return jsonResponse(500, {
        ok: false,
        slot,
        jst_date: todayStr,
        error: "Failed to load evening return plans",
      });
    }
    todayReturnUserIds = new Set(
      ((data ?? []) as { user_id: string }[]).map((r) => r.user_id)
    );
  } else if (slot === "month_end") {
    const { data, error } = await admin
      .from("transactions")
      .select("user_id, scope, type, amount, payer_ratio, settlement_id")
      .eq("scope", "shared")
      .eq("type", "expense")
      .is("settlement_id", null);

    if (error) {
      return jsonResponse(500, {
        ok: false,
        slot,
        jst_date: todayStr,
        error: "Failed to load shared settlement summary",
      });
    }
    unsettledShared = (data ?? []) as typeof unsettledShared;
  }

  // 5) ユーザーごとに条件判定 → 先勝ちロック → 送信（集計のみ返却し PII・本文は一切返さない）
  let sentUsers = 0;
  let sentDevices = 0;
  const skippedCounts = {
    disabled: 0,
    quiet_hours: 0,
    condition_not_met: 0,
    no_subscriptions: 0,
    already_dispatched: 0,
    failed: 0,
  };

  for (const user of allowedUsers) {
    const userSettings = resolveUserSettings(settingsMap.get(user.id));

    const isEnabled =
      slot === "morning"
        ? userSettings.remind_morning
        : slot === "evening"
          ? userSettings.remind_evening
          : userSettings.remind_month_end;

    if (!isEnabled) {
      skippedCounts.disabled += 1;
      continue;
    }

    if (
      userSettings.quiet_hours_enabled &&
      isInQuietHoursJst(userSettings.quiet_start, userSettings.quiet_end)
    ) {
      skippedCounts.quiet_hours += 1;
      continue;
    }

    let payload: PushMessagePayload | null = null;

    if (slot === "morning") {
      const lines: string[] = [];
      if (!todayReturnUserIds.has(user.id)) {
        lines.push("今日の帰宅予定が未入力です");
      }
      if (expiringItems.length > 0) {
        const names = summarizeNames(expiringItems.map((i) => i.name));
        lines.push(
          `期限間近の食材 ${expiringItems.length}件${names ? `（${names}）` : ""}`
        );
      }
      const userChores = dueChores.filter(
        (c) => c.assignee_id === user.id || c.assignee_id === null
      );
      if (userChores.length > 0) {
        const titles = summarizeNames(userChores.map((c) => c.title));
        lines.push(
          `今日までの家事 ${userChores.length}件${titles ? `（${titles}）` : ""}`
        );
      }

      if (lines.length > 0) {
        payload = {
          title: "Benlich 朝のリマインド",
          body: lines.join(" / "),
          url: "/",
          tag: `home-app-morning-${todayStr}`,
        };
      }
    } else if (slot === "evening") {
      if (!todayReturnUserIds.has(user.id)) {
        payload = {
          title: "帰宅予定が未入力です",
          body: "今日の帰宅時刻・在宅・夕食の要否を登録しておきましょう",
          url: "/",
          tag: `home-app-evening-${todayStr}`,
        };
      }
    } else if (slot === "month_end") {
      const otherUser = allowedUsers.find((u) => u.id !== user.id) ?? null;
      const summary = computeSettlementSummary(
        unsettledShared,
        user.id,
        otherUser?.id ?? null
      );
      if (summary.amount > 0) {
        payload = {
          title: "月末の精算リマインド",
          body: `未精算の共有費が ${summary.unsettledCount} 件あります（差額 ${formatYen(
            summary.amount
          )}）。家計簿で確認しましょう`,
          url: "/budget",
          tag: `home-app-month-end-${todayStr}`,
        };
      }
    }

    if (!payload) {
      skippedCounts.condition_not_met += 1;
      continue;
    }

    if (!subscribedUserIds.has(user.id)) {
      skippedCounts.no_subscriptions += 1;
      continue;
    }

    const dispatchSlot: DispatchSlot = slot;
    const dispatchKey = `${dispatchSlot}:${todayStr}:${user.id}`;

    // 先勝ちロック INSERT（重複キー 23505 なら既に送信済み/実行中としてスキップ）
    const { error: claimError } = await admin
      .from("notification_dispatch_logs")
      .insert({
        dispatch_key: dispatchKey,
        slot: dispatchSlot,
        recipient_id: user.id,
        sent_count: 0,
      });

    if (claimError) {
      if (claimError.code === "23505") {
        skippedCounts.already_dispatched += 1;
      } else {
        skippedCounts.failed += 1;
      }
      continue;
    }

    const result = await sendPushToUser(user.id, payload);

    if (result.sent > 0) {
      await admin
        .from("notification_dispatch_logs")
        .update({ sent_count: result.sent })
        .eq("dispatch_key", dispatchKey);
      sentUsers += 1;
      sentDevices += result.sent;
    } else {
      // 送信 0 件（VAPID 未設定・一時障害・全購読失効等）の場合は先勝ち行をロールバック
      await admin
        .from("notification_dispatch_logs")
        .delete()
        .eq("dispatch_key", dispatchKey);
      if (result.skipped === "no_subscriptions") {
        skippedCounts.no_subscriptions += 1;
      } else {
        skippedCounts.failed += 1;
      }
    }
  }

  return jsonResponse(200, {
    ok: true,
    slot,
    jst_date: todayStr,
    sent_users: sentUsers,
    sent_devices: sentDevices,
    skipped_counts: skippedCounts,
  });
}
