import { mutate } from "swr";

export const swrKeys = {
  home: (todayStr: string) => `home:${todayStr}`,
  myReturnHistory: (userId: string) => `return-history:${userId}`,
  chores: () => "chores",
  shopping: () => "shopping",
  board: () => "board",
  inventory: () => "inventory",
  inventoryPurchases: () => "inventory:purchases",
  inventoryLogs: () => "inventory:logs",
  calendar: (year: number, month: number) =>
    `calendar:${year}-${String(month).padStart(2, "0")}`,
  budgetMonth: (year: number, month: number) =>
    `budget-month:${year}-${String(month).padStart(2, "0")}`,
  budgetShared: () => "budget:shared",
  personalAccounts: (userId: string) => `personal-accounts:${userId}`,
  notificationSettings: (userId: string) => `notification-settings:${userId}`,
} as const;

/**
 * プレフィックス一致する SWR キーを一括でバックグラウンド再検証する
 */
export function revalidateByPrefixes(prefixes: string[]): Promise<unknown[]> {
  return mutate(
    (key) =>
      typeof key === "string" && prefixes.some((p) => key.startsWith(p)),
    undefined,
    { revalidate: true }
  );
}
