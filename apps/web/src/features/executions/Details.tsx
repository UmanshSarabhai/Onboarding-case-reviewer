import type { ReactNode } from "react";
import { cx } from "../../components/ui/cx";

/** A grid of labelled values, styled like the case page's fields. */
export function Details({ className, children }: { className?: string; children: ReactNode }) {
  return <dl className={cx("grid grid-cols-2 gap-x-6 gap-y-4", className)}>{children}</dl>;
}

export function Detail({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cx("min-w-0", wide && "col-span-2")}>
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 text-sm break-words text-slate-900">{children}</dd>
    </div>
  );
}
