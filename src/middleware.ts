import { NextResponse, type NextRequest } from "next/server";
import { hasSupabaseAuthCookie } from "@/lib/supabase/cookies";

/**
 * 超軽量ローカルミドルウェア（外部 Auth 通信 0 回）
 * - 通常ページ遷移時のサーバー往復・コールドスタート待ちを排除
 * - 実際の JWT 署名検証と 2 名限定認可は、ブラウザ直接通信時の Supabase PostgREST + DB RLS
 *   （public.is_allowed_user()）および /auth/callback・/api/push/* のサーバー側検証で厳密に担保
 */
export function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (
    pathname === "/api/mcp" ||
    pathname.startsWith("/api/mcp/") ||
    pathname === "/api/cron" ||
    pathname.startsWith("/api/cron/")
  ) {
    return NextResponse.next();
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const isApiRoute = pathname.startsWith("/api/");

  if (!supabaseUrl || !supabaseAnonKey) {
    if (isApiRoute) {
      return NextResponse.json(
        { error: "Supabase environment variables are not configured" },
        { status: 500 }
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("error", "config");
    const res = NextResponse.redirect(url);
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  }

  const hasAuthCookie = hasSupabaseAuthCookie(request.cookies.getAll());

  if (!hasAuthCookie) {
    if (isApiRoute) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    const res = NextResponse.redirect(url);
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|manifest\\.json|sw\\.js|icons/|login|auth/callback|api/mcp|api/cron).*)",
  ],
};
