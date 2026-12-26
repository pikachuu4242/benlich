import { createBrowserClient } from "@supabase/ssr";
import {
  isSecureCookieContext,
  SESSION_COOKIE_MAX_AGE,
} from "@/lib/supabase/cookies";

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: {
        path: "/",
        sameSite: "lax",
        secure: isSecureCookieContext(),
        maxAge: SESSION_COOKIE_MAX_AGE,
      },
    }
  );
}
