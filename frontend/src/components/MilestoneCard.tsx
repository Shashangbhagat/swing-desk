import type { LucideIcon } from 'lucide-react';

interface MilestoneCardProps {
  milestoneId: string;
  title: string;
  subtitle: string;
  description: string;
  icon: LucideIcon;
  highlights: string[];
}

export function MilestoneCard({
  milestoneId,
  title,
  subtitle,
  description,
  icon: Icon,
  highlights,
}: MilestoneCardProps) {
  return (
    <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-6 shadow-lg">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-emerald-500/20 bg-emerald-500/10 text-emerald-400">
            <Icon className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
                {milestoneId}
              </span>
              <span className="text-xs font-medium text-slate-400">{subtitle}</span>
            </div>
            <h1 className="mt-1.5 text-xl font-semibold tracking-tight text-slate-100">
              {title}
            </h1>
          </div>
        </div>
        <span className="rounded-full border border-slate-700/80 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-300">
          Planned Module
        </span>
      </div>

      <p className="mt-4 max-w-3xl text-sm leading-relaxed text-slate-300">
        {description}
      </p>

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        {highlights.map((item) => (
          <div
            key={item}
            className="rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-3 text-xs text-slate-300"
          >
            {item}
          </div>
        ))}
      </div>
    </div>
  );
}
