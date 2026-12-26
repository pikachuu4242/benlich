import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isEmailAllowed } from "@/lib/auth/allowlist";
import { sendPushToUser } from "@/lib/push/webpush";

export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user || !isEmailAllowed(user.email)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await sendPushToUser(user.id, {
    title: "Benlich（テスト通知）",
    body: "プッシュ通知が正常に届いています！",
    url: "/settings",
    tag: "home-app-test",
  });

  return NextResponse.json({ ok: true, ...result });
}
