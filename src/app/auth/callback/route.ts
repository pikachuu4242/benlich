import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isEmailAllowed } from "@/lib/auth/allowlist";
import { normalizeSupabaseCookieOptions } from "@/lib/supabase/cookies";

function getRequestProtocol(request: NextRequest): string {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    const first = forwardedProto.split(",")[0]?.trim();
    if (first === "https" || first === "http") {
      return `${first}:`;
    }
  }
  return request.nextUrl.protocol;
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const errorParam = searchParams.get("error");
  const errorCode = searchParams.get("error_code");
  const errorDescription = searchParams.get("error_description");
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/";
  const protocol = getRequestProtocol(request);

  const pendingCookies: {
    name: string;
    value: string;
    options: CookieOptions;
  }[] = [];

  function buildRedirect(targetPath: string): NextResponse {
    const response = NextResponse.redirect(`${origin}${targetPath}`);
    response.headers.set("Cache-Control", "private, no-store");
    pendingCookies.forEach(({ name, value, options }) => {
      response.cookies.set(
        name,
        value,
        normalizeSupabaseCookieOptions(options, protocol)
      );
    });
    return response;
  }

  // DBトリガー(check_allowed_user_on_signup)での拒否やOAuth拒否を検知
  if (errorParam || errorCode || errorDescription) {
    return buildRedirect("/login?error=unauthorized");
  }

  if (!code) {
    return buildRedirect("/login?error=auth_failed");
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(
          cookiesToSet: {
            name: string;
            value: string;
            options: CookieOptions;
          }[]
        ) {
          cookiesToSet.forEach((cookie) => {
            request.cookies.set(cookie.name, cookie.value);
            const idx = pendingCookies.findIndex((c) => c.name === cookie.name);
            if (idx >= 0) {
              pendingCookies[idx] = cookie;
            } else {
              pendingCookies.push(cookie);
            }
          });
        },
      },
    }
  );

  const { error: exchangeError } =
    await supabase.auth.exchangeCodeForSession(code);

  if (exchangeError) {
    return buildRedirect("/login?error=unauthorized");
  }

  const {
    data: { user },
    error: getUserError,
  } = await supabase.auth.getUser();

  if (getUserError || !user || !isEmailAllowed(user.email)) {
    await supabase.auth.signOut();
    return buildRedirect("/login?error=unauthorized");
  }

  // DB側 profiles / RLS での認可も二重確認
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError || !profile) {
    await supabase.auth.signOut();
    return buildRedirect("/login?error=unauthorized");
  }

  const safeNext =
    next.startsWith("/") && !next.startsWith("//") ? next : "/";

  return buildRedirect(safeNext);
}
