import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isEmailAllowed } from "@/lib/auth/allowlist";
import {
  sendPartnerNotification,
  VALID_PUSH_EVENTS,
} from "@/lib/push/notify-partner";
import type { Profile, PushNotifyEvent } from "@/lib/types";

interface NotifyBody {
  event?: PushNotifyEvent;
  summary?: string;
  url?: string;
}

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user || !isEmailAllowed(user.email)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: NotifyBody;
  try {
    body = (await request.json()) as NotifyBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const event = body.event;
  const summary = (body.summary ?? "").trim();

  if (!event || !VALID_PUSH_EVENTS.includes(event) || !summary) {
    return NextResponse.json(
      { error: "Invalid event or summary" },
      { status: 400 }
    );
  }

  const { data: profilesData, error: profilesError } = await supabase
    .from("profiles")
    .select("id, display_name");

  if (profilesError || !profilesData) {
    return NextResponse.json(
      { error: "Failed to load profiles" },
      { status: 500 }
    );
  }

  const profiles = profilesData as Pick<Profile, "id" | "display_name">[];
  const sender = profiles.find((p) => p.id === user.id);
  const partner = profiles.find((p) => p.id !== user.id);

  if (!sender) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const result = await sendPartnerNotification({
    senderDisplayName: sender.display_name,
    partnerId: partner?.id ?? null,
    event,
    summary,
    url: body.url,
  });

  return NextResponse.json(result);
}
