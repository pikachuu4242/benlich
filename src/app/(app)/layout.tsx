import { AppProvider } from "@/components/providers/AppProvider";
import { BottomNav } from "@/components/layout/BottomNav";

export default function AuthenticatedAppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="min-h-dvh bg-slate-50 pb-24">
      <AppProvider>{children}</AppProvider>
      <BottomNav />
    </div>
  );
}
