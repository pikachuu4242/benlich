"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { SWRConfig } from "swr";
import { createClient } from "@/lib/supabase/client";
import { isRetryableAuthError } from "@/lib/supabase/cookies";
import { ensureCurrentMonthRecurringExpenses } from "@/lib/budget-server";
import { revalidateByPrefixes, swrKeys } from "@/lib/swr-keys";
import { PageRetryError, PageSkeleton } from "@/components/layout/PageSkeleton";
import type { Profile } from "@/lib/types";

export interface AppSessionValue {
  userId: string;
  email: string;
  myProfile: Profile;
  partnerProfile: Profile | null;
  profiles: Profile[];
  updateMyDisplayName: (nextName: string) => void;
  refreshProfiles: () => Promise<void>;
}

const AppSessionContext = createContext<AppSessionValue | null>(null);

export function useAppSession(): AppSessionValue {
  const ctx = useContext(AppSessionContext);
  if (!ctx) {
    throw new Error("useAppSession must be used inside AppProvider");
  }
  return ctx;
}

function isJwtExpiredOrAuthError(error: {
  code?: string;
  status?: number;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (
    error.code === "PGRST301" ||
    error.code === "PGRST302" ||
    error.status === 401
  ) {
    return true;
  }
  if (
    typeof error.message === "string" &&
    /jwt|token|expired|unauthorized/i.test(error.message)
  ) {
    return true;
  }
  return false;
}

function isForbiddenRlsError(error: {
  code?: string;
  status?: number;
} | null): boolean {
  if (!error) return false;
  return error.code === "42501" || error.status === 403;
}

// 1セッションにつき1回だけ当月固定費補完を実行するためのモジュールスコープフラグ
let recurringEnsuredUserId: string | null = null;

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [sessionState, setSessionState] = useState<{
    status: "loading" | "ready" | "retryable_error";
    value: Omit<
      AppSessionValue,
      "updateMyDisplayName" | "refreshProfiles"
    > | null;
    errorMessage?: string;
  }>({ status: "loading", value: null });

  const hasLoadedOnceRef = useRef(false);

  const loadSession = useCallback(async () => {
    const supabase = createClient();

    try {
      let activeUserId: string | null = null;
      let activeEmail: string | null = null;

      const {
        data: { session },
        error: sessionErr,
      } = await supabase.auth.getSession();

      if (session?.user?.id && session.user.email) {
        activeUserId = session.user.id;
        activeEmail = session.user.email;
      } else {
        if (isRetryableAuthError(sessionErr)) {
          if (!hasLoadedOnceRef.current) {
            setSessionState({
              status: "retryable_error",
              value: null,
              errorMessage:
                "通信が一時的に不安定でした。ログイン状態は保持されていますので再読み込みをお試しください。",
            });
          }
          return;
        }

        const {
          data: { user },
          error: userErr,
        } = await supabase.auth.getUser();

        if (!user) {
          if (isRetryableAuthError(userErr)) {
            if (!hasLoadedOnceRef.current) {
              setSessionState({
                status: "retryable_error",
                value: null,
                errorMessage:
                  "サーバーとの通信に失敗しました。再読み込みをお試しください。",
              });
            }
            return;
          }
          window.location.replace("/login");
          return;
        }

        activeUserId = user.id;
        activeEmail = user.email ?? null;
      }

      if (!activeUserId || !activeEmail) {
        window.location.replace("/login");
        return;
      }

      // DB RLS (public.is_allowed_user()) を必ず通過してプロフィールを取得
      let { data: profilesData, error: profilesErr } = await supabase
        .from("profiles")
        .select("id, email, display_name, created_at, updated_at")
        .order("created_at", { ascending: true });

      // JWT 期限切れ (PGRST301 / 401) 時は即 signOut せず、まず refreshSession / getUser を試行
      if (profilesErr && isJwtExpiredOrAuthError(profilesErr)) {
        const { data: refreshed, error: refreshErr } =
          await supabase.auth.refreshSession();

        if (refreshErr) {
          if (isRetryableAuthError(refreshErr)) {
            if (!hasLoadedOnceRef.current) {
              setSessionState({
                status: "retryable_error",
                value: null,
                errorMessage:
                  "セッションの更新中に通信エラーが発生しました。再読み込みをお試しください。",
              });
            }
            return;
          }
          // refreshSession でダメなら getUser で最終確認
          const {
            data: { user: verifiedUser },
            error: verifyErr,
          } = await supabase.auth.getUser();
          if (!verifiedUser) {
            if (isRetryableAuthError(verifyErr)) {
              if (!hasLoadedOnceRef.current) {
                setSessionState({
                  status: "retryable_error",
                  value: null,
                });
              }
              return;
            }
            await supabase.auth.signOut();
            window.location.replace("/login");
            return;
          }
          activeUserId = verifiedUser.id;
          activeEmail = verifiedUser.email ?? activeEmail;
        } else if (refreshed.session?.user) {
          activeUserId = refreshed.session.user.id;
          activeEmail = refreshed.session.user.email ?? activeEmail;
        }

        const retryRes = await supabase
          .from("profiles")
          .select("id, email, display_name, created_at, updated_at")
          .order("created_at", { ascending: true });
        profilesData = retryRes.data;
        profilesErr = retryRes.error;
      }

      if (profilesErr) {
        if (isForbiddenRlsError(profilesErr)) {
          await supabase.auth.signOut();
          window.location.replace("/login?error=unauthorized");
          return;
        }
        // 一時的なネットワーク・5xx エラーでは signOut せずキャッシュ維持または再試行 UI
        if (!hasLoadedOnceRef.current) {
          setSessionState({
            status: "retryable_error",
            value: null,
            errorMessage:
              "データの読み込みに失敗しました。通信状況をご確認のうえ再試行してください。",
          });
        }
        return;
      }

      // error === null の場合のみ「0件／自分のプロフィール不在 = 許可外」と判定
      const profiles = (profilesData ?? []) as Profile[];
      const myProfile = profiles.find((p) => p.id === activeUserId) ?? null;

      if (!myProfile) {
        await supabase.auth.signOut();
        window.location.replace("/login?error=unauthorized");
        return;
      }

      const partnerProfile =
        profiles.find((p) => p.id !== activeUserId) ?? null;

      hasLoadedOnceRef.current = true;
      setSessionState({
        status: "ready",
        value: {
          userId: activeUserId,
          email: activeEmail,
          myProfile,
          partnerProfile,
          profiles,
        },
      });

      // 1セッションにつき1回だけ当月固定費をバックグラウンドで冪等補完
      if (recurringEnsuredUserId !== myProfile.id) {
        recurringEnsuredUserId = myProfile.id;
        void ensureCurrentMonthRecurringExpenses(supabase, myProfile.id)
          .then((generatedCount) => {
            if (generatedCount > 0) {
              void revalidateByPrefixes([
                "home:",
                "budget-month:",
                swrKeys.budgetShared(),
                swrKeys.personalAccounts(myProfile.id),
              ]);
            }
          })
          .catch(() => {
            // 次回リロード時に再試行できるようフラグを戻す
            recurringEnsuredUserId = null;
          });
      }
    } catch {
      if (!hasLoadedOnceRef.current) {
        setSessionState({
          status: "retryable_error",
          value: null,
          errorMessage:
            "通信が一時的に不安定でした。再読み込みをお試しください。",
        });
      }
    }
  }, []);

  useEffect(() => {
    void loadSession();
    const supabase = createClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        recurringEnsuredUserId = null;
        window.location.replace("/login");
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [loadSession]);

  const updateMyDisplayName = useCallback((nextName: string) => {
    setSessionState((prev) => {
      if (!prev.value) return prev;
      const updatedMy = { ...prev.value.myProfile, display_name: nextName };
      return {
        ...prev,
        value: {
          ...prev.value,
          myProfile: updatedMy,
          profiles: prev.value.profiles.map((p) =>
            p.id === updatedMy.id ? updatedMy : p
          ),
        },
      };
    });
  }, []);

  const contextValue = useMemo<AppSessionValue | null>(() => {
    if (!sessionState.value) return null;
    return {
      ...sessionState.value,
      updateMyDisplayName,
      refreshProfiles: loadSession,
    };
  }, [sessionState.value, updateMyDisplayName, loadSession]);

  return (
    <SWRConfig
      value={{
        keepPreviousData: true,
        dedupingInterval: 10_000,
        revalidateOnFocus: true,
        focusThrottleInterval: 60_000,
        revalidateOnReconnect: true,
        shouldRetryOnError: (err: unknown) => {
          const e = err as { code?: string; status?: number } | null;
          if (!e) return true;
          if (
            e.status === 401 ||
            e.status === 403 ||
            e.code === "42501" ||
            e.code === "PGRST301"
          ) {
            return false;
          }
          return true;
        },
        errorRetryCount: 2,
      }}
    >
      {sessionState.status === "loading" && <PageSkeleton />}
      {sessionState.status === "retryable_error" && (
        <PageRetryError
          message={sessionState.errorMessage}
          onRetry={() => {
            setSessionState({ status: "loading", value: null });
            void loadSession();
          }}
        />
      )}
      {sessionState.status === "ready" && contextValue && (
        <AppSessionContext.Provider value={contextValue}>
          {children}
        </AppSessionContext.Provider>
      )}
    </SWRConfig>
  );
}
