import type { CookieOptions } from "@supabase/ssr";

// ブラウザの Cookie 最大保持期間上限（400日）
export const SESSION_COOKIE_MAX_AGE = 60 * 60 * 24 * 400;

export function isSecureCookieContext(protocol?: string): boolean {
  if (protocol) {
    return protocol === "https:";
  }
  if (typeof window !== "undefined") {
    return window.location.protocol === "https:";
  }
  return process.env.NODE_ENV === "production";
}

export function normalizeSupabaseCookieOptions(
  options: CookieOptions | undefined,
  protocol?: string
): CookieOptions {
  const isDeleting =
    options?.maxAge === 0 ||
    (options?.expires !== undefined &&
      new Date(options.expires).getTime() <= Date.now());

  return {
    ...options,
    path: "/",
    sameSite: "lax",
    secure: isSecureCookieContext(protocol),
    maxAge: isDeleting ? 0 : SESSION_COOKIE_MAX_AGE,
  };
}

export function hasSupabaseAuthCookie(
  cookies: { name: string; value: string }[]
): boolean {
  return cookies.some(
    (c) =>
      c.name.startsWith("sb-") &&
      c.name.includes("-auth-token") &&
      c.value.length > 0
  );
}

export function isRetryableAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: string; status?: number; message?: string };
  if (err.name === "AuthRetryableFetchError") return true;
  if (typeof err.status === "number" && (err.status === 0 || err.status >= 500)) {
    return true;
  }
  if (
    typeof err.message === "string" &&
    /fetch failed|network|timeout|ECONNRESET|ETIMEDOUT/i.test(err.message)
  ) {
    return true;
  }
  return false;
}
