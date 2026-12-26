import type { SupabaseClient } from "@supabase/supabase-js";
import { verifyBearerSecret } from "@/lib/auth/bearer";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Profile } from "@/lib/types";

export interface McpForbiddenTokens {
  exactIds: string[];
  emails: string[];
  displayNames: string[];
}

export interface McpOwnerContext {
  admin: SupabaseClient;
  me: Pick<Profile, "id" | "email" | "display_name">;
  partner: Pick<Profile, "id" | "email" | "display_name"> | null;
  forbiddenTokens: McpForbiddenTokens;
}

export class McpAuthHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "McpAuthHttpError";
    this.status = status;
  }
}

/**
 * Authorization: Bearer <MUSE_MCP_API_KEY> を定数時間で検証する。
 */
export function verifyMcpBearerToken(request: Request): boolean {
  return verifyBearerSecret(request, process.env.MUSE_MCP_API_KEY);
}

/**
 * MUSE_OWNER_EMAIL から所有者本人（me）とパートナー（存在すれば）を解決する。
 * - allowed_users と profiles の両方に所有者メールが存在することを厳密検証
 * - エラー時はメールアドレス等の詳細を一切外部へ露出しない
 */
export async function resolveMcpOwnerContext(): Promise<McpOwnerContext> {
  const ownerEmail = process.env.MUSE_OWNER_EMAIL?.trim().toLowerCase() ?? "";
  if (!ownerEmail) {
    throw new McpAuthHttpError("MCP server is not configured", 500);
  }

  let admin: SupabaseClient;
  try {
    admin = createAdminClient();
  } catch {
    throw new McpAuthHttpError("MCP server storage is not configured", 500);
  }

  const [allowedRes, profilesRes] = await Promise.all([
    admin.from("allowed_users").select("email"),
    admin.from("profiles").select("id, email, display_name"),
  ]);

  if (allowedRes.error || profilesRes.error) {
    throw new McpAuthHttpError("Failed to verify MCP owner", 500);
  }

  const allowedEmails = ((allowedRes.data ?? []) as { email: string }[]).map(
    (row) => row.email.trim().toLowerCase()
  );
  if (!allowedEmails.includes(ownerEmail)) {
    throw new McpAuthHttpError("Forbidden", 403);
  }

  const profiles = (profilesRes.data ?? []) as Pick<
    Profile,
    "id" | "email" | "display_name"
  >[];
  const me = profiles.find(
    (profile) => profile.email.trim().toLowerCase() === ownerEmail
  );
  if (!me) {
    throw new McpAuthHttpError("Forbidden", 403);
  }

  const otherProfiles = profiles.filter((profile) => profile.id !== me.id);
  const partner = otherProfiles[0] ?? null;

  const exactIds = Array.from(
    new Set(
      otherProfiles.map((p) => p.id.trim()).filter((v) => v.length > 0)
    )
  );

  const emails = Array.from(
    new Set(
      [
        ...otherProfiles.map((p) => p.email.trim().toLowerCase()),
        ...allowedEmails.filter((email) => email !== ownerEmail),
      ].filter((v) => v.length > 0)
    )
  );

  const displayNames = Array.from(
    new Set(
      otherProfiles
        .map((p) => p.display_name.trim())
        .filter((v) => v.length > 0)
    )
  ).sort((a, b) => b.length - a.length);

  return {
    admin,
    me,
    partner,
    forbiddenTokens: {
      exactIds,
      emails,
      displayNames,
    },
  };
}
