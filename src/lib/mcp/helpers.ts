import type { McpOwnerContext } from "@/lib/mcp/auth";
import { assertNoPartnerLeak, sanitizeDtoForMcp } from "@/lib/mcp/privacy";

export function isValidDateStr(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isValidMonthStr(value: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(value)) return false;
  const [, m] = value.split("-").map(Number);
  return m >= 1 && m <= 12;
}

export function isValidTimeStr(value: string): boolean {
  if (!/^\d{2}:\d{2}$/.test(value)) return false;
  const [h, m] = value.split(":").map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

/**
 * ツール結果の DTO を事前マスクし、JSON シリアライズ後に最終漏洩アサーションを通過した文字列のみ返す。
 */
export function buildMcpJsonToolResult(
  ctx: McpOwnerContext,
  payload: unknown
) {
  const sanitized = sanitizeDtoForMcp(payload, ctx.forbiddenTokens.displayNames);
  const text = JSON.stringify(sanitized, null, 2);
  assertNoPartnerLeak(text, ctx.forbiddenTokens);
  return {
    content: [{ type: "text" as const, text }],
  };
}

export function buildMcpErrorToolResult(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}
