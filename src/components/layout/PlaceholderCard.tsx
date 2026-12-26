import { Clock } from "lucide-react";

interface PlaceholderCardProps {
  title: string;
  phaseLabel: string;
  description: string;
  compact?: boolean;
}

export function PlaceholderCard({
  title,
  phaseLabel,
  description,
  compact = false,
}: PlaceholderCardProps) {
  return (
    <section
      className={`rounded-2xl border border-dashed border-slate-300 bg-white/80 ${
        compact ? "p-4" : "p-6 text-center"
      }`}
    >
      <div
        className={`flex items-center gap-2 ${
          compact ? "justify-between" : "flex-col justify-center"
        }`}
      >
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
            <Clock className="h-4 w-4" />
          </span>
          <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
          {phaseLabel}・準備中
        </span>
      </div>
      <p
        className={`mt-2 text-xs leading-relaxed text-slate-500 ${
          compact ? "" : "mx-auto max-w-xs"
        }`}
      >
        {description}
      </p>
    </section>
  );
}
