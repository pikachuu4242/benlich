import { createAdminClient } from "@/lib/supabase/admin";
import { isInQuietHoursJst } from "@/lib/date";
import { sendPushToUser } from "@/lib/push/webpush";
import type {
  NotificationMode,
  NotificationSettings,
  PushNotifyEvent,
} from "@/lib/types";

export const VALID_PUSH_EVENTS: PushNotifyEvent[] = [
  "return_change",
  "chore_assigned",
  "shopping_added",
  "board_post",
];

const EVENT_TITLES: Record<PushNotifyEvent, string> = {
  return_change: "帰宅予定の更新",
  chore_assigned: "家事が割り当てられました",
  shopping_added: "買い物リストに追加",
  board_post: "伝言板にメッセージ",
};

const EVENT_URLS: Record<PushNotifyEvent, string> = {
  return_change: "/",
  chore_assigned: "/chores",
  shopping_added: "/shopping",
  board_post: "/board",
};

function resolveEventMode(
  settings: Partial<NotificationSettings> | null,
  event: PushNotifyEvent
): NotificationMode {
  if (!settings) return "instant";
  switch (event) {
    case "return_change":
      return (
        settings.return_change_mode ??
        (settings.notify_return_change === false ? "off" : "instant")
      );
    case "chore_assigned":
      return (
        settings.chore_assigned_mode ??
        (settings.notify_chore_assigned === false ? "off" : "instant")
      );
    case "shopping_added":
      return (
        settings.shopping_added_mode ??
        (settings.notify_shopping_added === false ? "off" : "instant")
      );
    case "board_post":
      return (
        settings.board_post_mode ??
        (settings.notify_board_post === false ? "off" : "instant")
      );
  }
}

export interface SendPartnerNotificationParams {
  senderDisplayName: string;
  partnerId: string | null;
  event: PushNotifyEvent;
  summary: string;
  url?: string;
}

export interface SendPartnerNotificationResult {
  ok: true;
  sent: number;
  queued?: number;
  failed?: number;
  cleaned?: number;
  skipped?: string;
}

/**
 * 相手の通知設定（instant / digest / off）および静かな時間帯（JST）を尊重して即時 Web Push 送信、
 * またはまとめ通知キュー（notification_queue）への登録を行う。
 */
export async function sendPartnerNotification(
  params: SendPartnerNotificationParams
): Promise<SendPartnerNotificationResult> {
  if (!params.partnerId) {
    return { ok: true, sent: 0, skipped: "partner_not_registered" };
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: true, sent: 0, skipped: "service_role_not_configured" };
  }

  const { data: settingsData } = await admin
    .from("notification_settings")
    .select("*")
    .eq("user_id", params.partnerId)
    .maybeSingle();

  const settings = settingsData as Partial<NotificationSettings> | null;
  const mode = resolveEventMode(settings, params.event);

  if (mode === "off") {
    return {
      ok: true,
      sent: 0,
      skipped: "disabled_by_recipient",
    };
  }

  const title = `${params.senderDisplayName}・${EVENT_TITLES[params.event]}`;
  const targetUrl = params.url ?? EVENT_URLS[params.event];

  if (mode === "digest") {
    const { error: queueError } = await admin
      .from("notification_queue")
      .insert({
        recipient_id: params.partnerId,
        event_type: params.event,
        title,
        body: params.summary,
        url: targetUrl,
      });

    if (queueError) {
      return {
        ok: true,
        sent: 0,
        queued: 0,
        skipped: "digest_queue_failed",
      };
    }

    return {
      ok: true,
      sent: 0,
      queued: 1,
    };
  }

  if (
    settings?.quiet_hours_enabled &&
    settings.quiet_start &&
    settings.quiet_end &&
    isInQuietHoursJst(settings.quiet_start, settings.quiet_end)
  ) {
    return {
      ok: true,
      sent: 0,
      skipped: "quiet_hours",
    };
  }

  const result = await sendPushToUser(params.partnerId, {
    title,
    body: params.summary,
    url: targetUrl,
    tag: `home-app-${params.event}`,
  });

  return { ok: true, ...result };
}

/**
 * MCP 書き込みツールからのベストエフォート通知。
 * - MUSE_MCP_ENABLE_PUSH=true のときのみ実行（デフォルトはオフ）
 * - パートナーの通知設定・静かな時間帯・購読有無を推測されないよう、結果は返さない
 */
export async function notifyPartnerFromMcpIfEnabled(
  params: SendPartnerNotificationParams
): Promise<void> {
  if (process.env.MUSE_MCP_ENABLE_PUSH !== "true") {
    return;
  }
  if (!params.partnerId) {
    return;
  }
  try {
    await sendPartnerNotification(params);
  } catch {
    // 通知失敗で書き込みツール自体を失敗させない
  }
}
