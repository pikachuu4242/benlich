"use client";

import { useState } from "react";
import useSWR from "swr";
import {
  Pin,
  PinOff,
  Edit3,
  Trash2,
  CheckCheck,
  Send,
  Users,
  UserCheck,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatDateTimeJa } from "@/lib/date";
import { notifyPartner } from "@/lib/push/client";
import { useAppSession } from "@/components/providers/AppProvider";
import { fetchBoardData } from "@/lib/client-fetchers";
import { revalidateByPrefixes, swrKeys } from "@/lib/swr-keys";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageRetryError, PageSkeleton } from "@/components/layout/PageSkeleton";
import type { BoardPost } from "@/lib/types";

function sortPosts(list: BoardPost[]): BoardPost[] {
  return [...list].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    return b.created_at.localeCompare(a.created_at);
  });
}

export function BoardClient() {
  const { myProfile, partnerProfile, profiles } = useAppSession();
  const { data: posts, error, mutate } = useSWR(
    swrKeys.board(),
    fetchBoardData
  );

  const [body, setBody] = useState("");
  const [target, setTarget] = useState<"all" | "partner">("all");
  const [isPinned, setIsPinned] = useState(false);
  const [saving, setSaving] = useState(false);

  const [editingPost, setEditingPost] = useState<BoardPost | null>(null);
  const [editBody, setEditBody] = useState("");
  const [editTarget, setEditTarget] = useState<"all" | "partner">("all");

  const [toast, setToast] = useState<string | null>(null);

  if (!posts && error) {
    return <PageRetryError onRetry={() => void mutate()} />;
  }

  if (!posts) {
    return (
      <div>
        <PageHeader title="伝言板" subtitle="伝言メモ・連絡事項" backHref="/more" />
        <PageSkeleton />
      </div>
    );
  }

  const profileMap = new Map(profiles.map((p) => [p.id, p.display_name]));

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = body.trim();
    if (!trimmed) return;
    if (trimmed.length > 500) {
      setToast("500文字以内で入力してください。");
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const recipientId =
        target === "partner" && partnerProfile ? partnerProfile.id : null;

      const { data, error: insErr } = await supabase
        .from("board_posts")
        .insert({
          author_id: myProfile.id,
          recipient_id: recipientId,
          body: trimmed,
          is_pinned: isPinned,
        })
        .select("*")
        .single();

      if (insErr || !data) {
        setToast("投稿に失敗しました。");
        return;
      }

      const created = data as BoardPost;
      void mutate((prev) => sortPosts([created, ...(prev ?? [])]), {
        revalidate: false,
      });
      void revalidateByPrefixes(["home:"]);
      setBody("");
      setIsPinned(false);
      setTarget("all");

      if (recipientId && partnerProfile) {
        const preview =
          trimmed.length > 60 ? `${trimmed.slice(0, 60)}…` : trimmed;
        void notifyPartner({
          event: "board_post",
          summary: preview,
          url: "/board",
        });
        setToast(`${partnerProfile.display_name} 宛てに投稿しました（通知送信）`);
      } else {
        setToast("伝言を投稿しました");
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePin(post: BoardPost) {
    const nextPinned = !post.is_pinned;
    const snapshot = posts;
    void mutate(
      (prev) =>
        sortPosts(
          (prev ?? []).map((p) =>
            p.id === post.id ? { ...p, is_pinned: nextPinned } : p
          )
        ),
      { revalidate: false }
    );
    const supabase = createClient();
    const { data, error: updErr } = await supabase
      .from("board_posts")
      .update({ is_pinned: nextPinned })
      .eq("id", post.id)
      .select("*")
      .single();

    if (updErr || !data) {
      void mutate(snapshot, { revalidate: false });
      setToast("ピン留めの更新に失敗しました。");
      return;
    }
    const updated = data as BoardPost;
    void mutate(
      (prev) =>
        sortPosts((prev ?? []).map((p) => (p.id === updated.id ? updated : p))),
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:"]);
  }

  async function handleMarkRead(post: BoardPost) {
    const nowIso = new Date().toISOString();
    const snapshot = posts;
    void mutate(
      (prev) =>
        (prev ?? []).map((p) =>
          p.id === post.id
            ? { ...p, read_by: myProfile.id, read_at: nowIso }
            : p
        ),
      { revalidate: false }
    );
    const supabase = createClient();
    const { data, error: updErr } = await supabase
      .from("board_posts")
      .update({ read_by: myProfile.id, read_at: nowIso })
      .eq("id", post.id)
      .select("*")
      .single();

    if (updErr || !data) {
      void mutate(snapshot, { revalidate: false });
      setToast("既読の更新に失敗しました。");
      return;
    }
    const updated = data as BoardPost;
    void mutate(
      (prev) => (prev ?? []).map((p) => (p.id === updated.id ? updated : p)),
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:"]);
    setToast("「見たよ」を付けました");
  }

  function startEdit(post: BoardPost) {
    setEditingPost(post);
    setEditBody(post.body);
    setEditTarget(post.recipient_id ? "partner" : "all");
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPost) return;
    const trimmed = editBody.trim();
    if (!trimmed || trimmed.length > 500) {
      setToast("1〜500文字で入力してください。");
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const recipientId =
        editTarget === "partner" && partnerProfile ? partnerProfile.id : null;

      const { data, error: updErr } = await supabase
        .from("board_posts")
        .update({
          body: trimmed,
          recipient_id: recipientId,
        })
        .eq("id", editingPost.id)
        .select("*")
        .single();

      if (updErr || !data) {
        setToast("編集の保存に失敗しました。");
        return;
      }
      const updated = data as BoardPost;
      void mutate(
        (prev) =>
          sortPosts(
            (prev ?? []).map((p) => (p.id === updated.id ? updated : p))
          ),
        { revalidate: false }
      );
      void revalidateByPrefixes(["home:"]);
      setEditingPost(null);
      setToast("投稿を更新しました");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(post: BoardPost) {
    if (!window.confirm("この投稿を削除しますか？")) return;
    const supabase = createClient();
    const { error: delErr } = await supabase
      .from("board_posts")
      .delete()
      .eq("id", post.id);

    if (delErr) {
      setToast("削除に失敗しました。");
      return;
    }
    void mutate((prev) => (prev ?? []).filter((p) => p.id !== post.id), {
      revalidate: false,
    });
    void revalidateByPrefixes(["home:"]);
    setToast("投稿を削除しました");
  }

  return (
    <div>
      <PageHeader title="伝言板" subtitle="伝言メモ・連絡事項" backHref="/more" />

      <main className="mx-auto max-w-lg space-y-4 px-4 py-4">
        {toast && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-900 px-4 py-3 text-xs text-white shadow-md">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-300"
            >
              閉じる
            </button>
          </div>
        )}

        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs"
        >
          <textarea
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={500}
            placeholder="伝言やメモを書く（例: 宅配便が明日午前に届きます）"
            className="w-full resize-none rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
          />
          <div className="mt-1 flex justify-end text-[11px] text-slate-400">
            {body.trim().length} / 500
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTarget("all")}
                className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold ${
                  target === "all"
                    ? "border-teal-600 bg-teal-50 text-teal-800"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                全員・メモ
              </button>
              <button
                type="button"
                disabled={!partnerProfile}
                onClick={() => partnerProfile && setTarget("partner")}
                className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 ${
                  target === "partner" && partnerProfile
                    ? "border-teal-600 bg-teal-50 text-teal-800"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                <UserCheck className="h-3.5 w-3.5" />
                {partnerProfile
                  ? `${partnerProfile.display_name}宛て（通知）`
                  : "相手（未登録）"}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsPinned((v) => !v)}
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold ${
                isPinned
                  ? "border-amber-400 bg-amber-50 text-amber-800"
                  : "border-slate-200 bg-white text-slate-500"
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
              ピン留め
            </button>
          </div>

          <button
            type="submit"
            disabled={saving || !body.trim()}
            className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            {saving ? "投稿中..." : "投稿する"}
          </button>
        </form>

        {posts.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center text-xs text-slate-500">
            まだ伝言はありません
          </div>
        ) : (
          <ul className="space-y-3">
            {posts.map((post) => {
              const authorName = profileMap.get(post.author_id) ?? "メンバー";
              const isFromPartner = post.author_id !== myProfile.id;
              const recipientName = post.recipient_id
                ? (profileMap.get(post.recipient_id) ?? "メンバー")
                : null;
              const readerName = post.read_by
                ? (profileMap.get(post.read_by) ?? "相手")
                : null;
              const canMarkRead = isFromPartner && !post.read_at;

              return (
                <li
                  key={post.id}
                  className={`rounded-2xl border bg-white p-4 shadow-2xs ${
                    post.is_pinned
                      ? "border-amber-300 bg-amber-50/20"
                      : "border-slate-200/80"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-bold text-slate-900">
                        {authorName}
                      </span>
                      {recipientName ? (
                        <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800">
                          → {recipientName}宛て
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                          メモ
                        </span>
                      )}
                      {post.is_pinned && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          <Pin className="h-3 w-3" />
                          ピン留め
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => handleTogglePin(post)}
                        aria-label={
                          post.is_pinned ? "ピン留め解除" : "ピン留め"
                        }
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-amber-600"
                      >
                        {post.is_pinned ? (
                          <PinOff className="h-4 w-4 text-amber-600" />
                        ) : (
                          <Pin className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(post)}
                        aria-label="編集"
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(post)}
                        aria-label="削除"
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <p className="mt-2.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">
                    {post.body}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-400">
                    <span>{formatDateTimeJa(post.created_at)}</span>

                    <div className="flex items-center gap-2">
                      {post.read_at && readerName ? (
                        <span className="inline-flex items-center gap-1 font-medium text-teal-700">
                          <CheckCheck className="h-3.5 w-3.5" />
                          {readerName}が見たよ（{formatDateTimeJa(post.read_at)}）
                        </span>
                      ) : canMarkRead ? (
                        <button
                          type="button"
                          onClick={() => handleMarkRead(post)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-xl bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          見たよ
                        </button>
                      ) : (
                        <span>未読</span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>

      {editingPost && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center"
          onClick={() => setEditingPost(null)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-white p-5 pb-8 shadow-xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                投稿を編集
              </h2>
              <button
                type="button"
                onClick={() => setEditingPost(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="mt-4 space-y-3">
              <textarea
                rows={4}
                value={editBody}
                onChange={(e) => setEditBody(e.target.value)}
                maxLength={500}
                required
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditTarget("all")}
                  className={`min-h-[38px] flex-1 rounded-xl border text-xs font-semibold ${
                    editTarget === "all"
                      ? "border-teal-600 bg-teal-50 text-teal-800"
                      : "border-slate-200 text-slate-600"
                  }`}
                >
                  全員・メモ
                </button>
                <button
                  type="button"
                  disabled={!partnerProfile}
                  onClick={() => partnerProfile && setEditTarget("partner")}
                  className={`min-h-[38px] flex-1 rounded-xl border text-xs font-semibold disabled:opacity-45 ${
                    editTarget === "partner" && partnerProfile
                      ? "border-teal-600 bg-teal-50 text-teal-800"
                      : "border-slate-200 text-slate-600"
                  }`}
                >
                  {partnerProfile
                    ? `${partnerProfile.display_name}宛て`
                    : "相手（未登録）"}
                </button>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[46px] w-full rounded-2xl bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {saving ? "保存中..." : "変更を保存"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
