export default function AppLoading() {
  return (
    <div className="mx-auto max-w-lg animate-pulse space-y-4 px-4 pt-5">
      <div className="flex items-center justify-between">
        <div className="space-y-1.5">
          <div className="h-3 w-20 rounded-full bg-slate-200" />
          <div className="h-6 w-32 rounded-lg bg-slate-200" />
        </div>
        <div className="h-8 w-16 rounded-full bg-slate-200" />
      </div>

      <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
        <div className="h-4 w-24 rounded bg-slate-200" />
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <div className="h-24 rounded-2xl bg-slate-100" />
          <div className="h-24 rounded-2xl bg-slate-100" />
        </div>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <div className="h-16 rounded-2xl bg-white ring-1 ring-slate-200/70" />
        <div className="h-16 rounded-2xl bg-white ring-1 ring-slate-200/70" />
        <div className="h-16 rounded-2xl bg-white ring-1 ring-slate-200/70" />
        <div className="h-16 rounded-2xl bg-white ring-1 ring-slate-200/70" />
      </div>

      <div className="space-y-2.5 rounded-2xl border border-slate-200/80 bg-white p-4">
        <div className="h-4 w-32 rounded bg-slate-200" />
        <div className="h-10 rounded-xl bg-slate-100" />
        <div className="h-10 rounded-xl bg-slate-100" />
        <div className="h-10 rounded-xl bg-slate-100" />
      </div>
    </div>
  );
}
