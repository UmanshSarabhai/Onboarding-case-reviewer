import { CircleAlert, Info, type LucideIcon, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./cx";

type CalloutTone = "info" | "warning" | "error";

const TONES: Record<CalloutTone, { icon: LucideIcon; box: string; iconColor: string }> = {
  info: { icon: Info, box: "border-slate-200 bg-slate-50 text-slate-700", iconColor: "text-slate-500" },
  warning: { icon: TriangleAlert, box: "border-amber-200 bg-amber-50 text-amber-900", iconColor: "text-amber-600" },
  error: { icon: CircleAlert, box: "border-red-200 bg-red-50 text-red-800", iconColor: "text-red-600" },
};

/** An inline message box. Errors are announced to screen readers. */
export function Callout({ tone = "info", title, className, children }: { tone?: CalloutTone; title?: string; className?: string; children?: ReactNode }) {
  const { icon: Icon, box, iconColor } = TONES[tone];
  return (
    <div role={tone === "error" ? "alert" : undefined} className={cx("flex gap-3 rounded-lg border px-4 py-3 text-sm", box, className)}>
      <Icon aria-hidden className={cx("mt-0.5 size-4 shrink-0", iconColor)} />
      <div className="min-w-0">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cx("whitespace-pre-line", title && "mt-1")}>{children}</div>}
      </div>
    </div>
  );
}
