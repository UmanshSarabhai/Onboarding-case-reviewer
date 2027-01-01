import { cx } from "./cx";

/** A placeholder block; size it with `className`. Pair loading regions with screen-reader text. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("rounded-md bg-slate-200/70 motion-safe:animate-pulse", className)} />;
}
