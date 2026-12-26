import { NextResponse } from "next/server";
import { verifyBearerSecret } from "@/lib/auth/bearer";
import { getTodayJst, isInQuietHoursJst } from "@/lib/date";
import { sendPushToUser, type PushMessagePayload } from "@/lib/push/webpush";
import { createAdminClient } from "@/lib/supabase/admin";
import type { NotificationSettings, Profile } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

interface QueueRow {
  id: string;
  recipient_id: string;
  event_type: string;
  title: string;
  body: string;
  url: string;
  created_at: string;
}

function jsonResponse(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

function truncateLine(text: string, maxLen = 40): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen)}…`;
}

function buildDigestPayload(
  items: QueueRow[],
  todayStr: string
): PushMessagePayload {
  if (items.length === 1) {
    const single = items[0];
    return {
      title: single.title,
      body: single.body,
      url: single.url || "/",
      tag: `home-app-digest-${todayStr}`,
    };
  }

  const maxLines = 3;
  const lines = items
    .slice(0, maxLines)
    .map((item) => `・${truncateLine(item.body, 36)}`);
  if (items.length > maxLines) {
    lines.push(`ほか ${items.length - maxLines} 件`);
  }

  return {
    title: `Benlich まとめ通知（${items.length}件）`,
    body: lines.join("\n"),
    url: "/",
    tag: `home-app-digest-${todayStr}`,
  };
}

export async function POST(request: Request) {
  if (!verifyBearerSecret(request, process.env.GAS_API_SECRET)) {
    return jsonResponse(401, { ok: false, error: "Unauthorized" });
  }

  const todayStr = getTodayJst();
  const cutoff48hIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return jsonResponse(500, { ok: false, error: "Storage is not configured" });
  }

  const [queueRes, allowedRes, profilesRes, settingsRes, subsRes] =
    await Promise.all([
      admin
        .from("notification_queue")
        .select("id, recipient_id, event_type, title, body, url, created_at")
        .is("sent_at", null)
        .gte("created_at", cutoff48hIso)
        .order("created_at", { ascending: true })
        .limit(200),
      admin.from("allowed_users").select("email"),
      admin.from("profiles").select("id, email"),
      admin
        .from("notification_settings")
        .select("user_id, quiet_hours_enabled, quiet_start, quiet_end"),
      admin.from("push_subscriptions").select("user_id"),
    ]);

  if (
    queueRes.error ||
    allowedRes.error ||
    profilesRes.error ||
    settingsRes.error ||
    subsRes.error
  ) {
    return jsonResponse(500, {
      ok: false,
      jst_date: todayStr,
      error: "Failed to load digest queue",
    });
  }

  const allowedEmailSet = new Set(
    ((allowedRes.data ?? []) as { email: string }[]).map((row) =>
      row.email.trim().toLowerCase()
    )
  );
  const allowedUserIds = new Set(
    ((profilesRes.data ?? []) as Pick<Profile, "id" | "email">[])
      .filter((p) => allowedEmailSet.has(p.email.trim().toLowerCase()))
      .map((p) => p.id)
  );

  const settingsMap = new Map(
    ((settingsRes.data ?? []) as Partial<NotificationSettings>[]).map((s) => [
      s.user_id ?? "",
      s,
    ])
  );
  const subscribedUserIds = new Set(
    ((subsRes.data ?? []) as { user_id: string }[]).map((s) => s.user_id)
  );

  const grouped = new Map<string, QueueRow[]>();
  for (const row of (queueRes.data ?? []) as QueueRow[]) {
    if (!allowedUserIds.has(row.recipient_id)) continue;
    const list = grouped.get(row.recipient_id) ?? [];
    list.push(row);
    grouped.set(row.recipient_id, list);
  }

  let sentUsers = 0;
  let sentDevices = 0;
  let markedItems = 0;
  const skippedCounts = {
    quiet_hours: 0,
    no_subscriptions: 0,
    failed: 0,
  };

  for (const [recipientId, items] of grouped.entries()) {
    const rawSettings = settingsMap.get(recipientId);
    const quietEnabled = rawSettings?.quiet_hours_enabled ?? false;
    const quietStart = rawSettings?.quiet_start ?? "23:00";
    const quietEnd = rawSettings?.quiet_end ?? "07:00";

    if (quietEnabled && isInQuietHoursJst(quietStart, quietEnd)) {
      skippedCounts.quiet_hours += 1;
      continue;
    }

    if (!subscribedUserIds.has(recipientId)) {
      skippedCounts.no_subscriptions += 1;
      continue;
    }

    const payload = buildDigestPayload(items, todayStr);
    const result = await sendPushToUser(recipientId, payload);

    if (result.sent > 0) {
      const ids = items.map((item) => item.id);
      const nowIso = new Date().toISOString();
      await admin
        .from("notification_queue")
        .update({ sent_at: nowIso })
        .in("id", ids)
        .is("sent_at", null);
      sentUsers += 1;
      sentDevices += result.sent;
      markedItems += ids.length;
    } else if (result.skipped === "no_subscriptions") {
      skippedCounts.no_subscriptions += 1;
    } else {
      skippedCounts.failed += 1;
    }
  }

  return jsonResponse(200, {
    ok: true,
    jst_date: todayStr,
    recipients_processed: grouped.size,
    sent_users: sentUsers,
    sent_devices: sentDevices,
    marked_items: markedItems,
    skipped_counts: skippedCounts,
  });
}
