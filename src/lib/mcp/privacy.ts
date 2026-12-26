import { formatYen, type SettlementSummary } from "@/lib/budget";
import type { McpForbiddenTokens } from "@/lib/mcp/auth";

export type AnonymizedActor = "me" | "partner" | "none";
export type AnonymizedAssignee = "me" | "partner" | "any";
export type AnonymizedRecipient = "all" | "me" | "partner";

export class PrivacyLeakDetectedError extends Error {
  constructor() {
    super("Response blocked by privacy boundary guard");
    this.name = "PrivacyLeakDetectedError";
  }
}

export function anonymizeActor(
  userId: string | null | undefined,
  meId: string
): AnonymizedActor {
  if (!userId) return "none";
  return userId === meId ? "me" : "partner";
}

export function anonymizeAssignee(
  userId: string | null | undefined,
  meId: string
): AnonymizedAssignee {
  if (!userId) return "any";
  return userId === meId ? "me" : "partner";
}

export function anonymizeRecipient(
  userId: string | null | undefined,
  meId: string
): AnonymizedRecipient {
  if (!userId) return "all";
  return userId === meId ? "me" : "partner";
}

/**
 * 自由記述テキスト等に含まれるパートナーの display_name を安全に [partner] へ置換する。
 * 正規表現は使わず replaceAll で記号混入による例外を防ぐ。
 */
export function maskPartnerDisplayNamesInText(
  text: string,
  displayNames: string[]
): string {
  if (!text || displayNames.length === 0) return text;
  let masked = text;
  for (const name of displayNames) {
    if (!name) continue;
    masked = masked.replaceAll(name, "[partner]");
  }
  return masked;
}

/**
 * DTO 内の全文字列値に対してパートナー display_name を事前マスクする。
 * （id / email はマスクせず、混入していれば最終アサーションで即ブロックさせる）
 */
export function sanitizeDtoForMcp<T>(value: T, displayNames: string[]): T {
  if (displayNames.length === 0) return value;

  if (typeof value === "string") {
    return maskPartnerDisplayNamesInText(value, displayNames) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      sanitizeDtoForMcp(item, displayNames)
    ) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = sanitizeDtoForMcp(val, displayNames);
    }
    return out as T;
  }
  return value;
}

/**
 * 最終レスポンス JSON 文字列にパートナーの id・email・display_name が一切含まれていないことを検証する。
 * 検知時はトークン値自体を露出せずに PrivacyLeakDetectedError を投げる。
 */
export function assertNoPartnerLeak(
  serializedJson: string,
  forbidden: McpForbiddenTokens
): void {
  if (!serializedJson) return;
  const lower = serializedJson.toLowerCase();

  for (const id of forbidden.exactIds) {
    if (id && lower.includes(id.toLowerCase())) {
      throw new PrivacyLeakDetectedError();
    }
  }

  for (const email of forbidden.emails) {
    if (email && lower.includes(email.toLowerCase())) {
      throw new PrivacyLeakDetectedError();
    }
  }

  for (const name of forbidden.displayNames) {
    if (
      name &&
      (serializedJson.includes(name) || lower.includes(name.toLowerCase()))
    ) {
      throw new PrivacyLeakDetectedError();
    }
  }
}

export interface AnonymousSettlementSummary {
  direction: "partner_owes_me" | "i_owe_partner" | "settled";
  amount: number;
  summary_text: string;
}

/**
 * 精算差額（額と方向のみ）を完全匿名化して返す。
 * パートナー支払い合計・個別明細・精算履歴メモは一切含めない。
 */
export function formatAnonymousSettlementSummary(
  summary: SettlementSummary,
  meId: string
): AnonymousSettlementSummary {
  if (summary.amount <= 0 || !summary.fromUserId || !summary.toUserId) {
    return {
      direction: "settled",
      amount: 0,
      summary_text: "精算済み（差額なし）",
    };
  }

  if (summary.toUserId === meId) {
    return {
      direction: "partner_owes_me",
      amount: summary.amount,
      summary_text: `パートナーから ${formatYen(summary.amount)} 受け取る予定`,
    };
  }

  return {
    direction: "i_owe_partner",
    amount: summary.amount,
    summary_text: `パートナーへ ${formatYen(summary.amount)} 支払う予定`,
  };
}
