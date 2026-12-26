import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isEmailAllowed } from "@/lib/auth/allowlist";
import { LoginCard } from "@/components/auth/LoginCard";

interface LoginPageProps {
  searchParams: Promise<{ error?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const errorCode = params.error;

  // 明確なエラー遷移時を除き、既に有効な許可セッションがあれば自動でホームへ戻す
  if (
    errorCode !== "unauthorized" &&
    errorCode !== "config" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    try {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user?.email && isEmailAllowed(user.email)) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("id")
          .eq("id", user.id)
          .maybeSingle();
        if (profile) {
          redirect("/");
        }
      }
    } catch {
      // ログイン画面表示を継続
    }
  }

  return <LoginCard errorCode={errorCode} />;
}
