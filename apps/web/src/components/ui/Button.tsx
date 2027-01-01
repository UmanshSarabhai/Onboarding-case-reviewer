import { LoaderCircle, type LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-indigo-600 text-white shadow-xs hover:bg-indigo-500 active:bg-indigo-700",
  secondary: "bg-white text-slate-700 shadow-xs ring-1 ring-slate-300 ring-inset hover:bg-slate-50 hover:text-slate-900",
  ghost: "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
  danger: "bg-white text-red-600 shadow-xs ring-1 ring-red-200 ring-inset hover:bg-red-50",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 px-3 text-xs",
  md: "h-9 gap-2 px-4 text-sm",
};

/** Button classes, for links that should look like buttons. */
export const buttonStyles = (variant: ButtonVariant = "primary", size: ButtonSize = "md") =>
  cx(
    "inline-flex cursor-pointer items-center justify-center rounded-lg font-medium whitespace-nowrap transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:pointer-events-none disabled:opacity-50",
    VARIANTS[variant],
    SIZES[size],
  );

export function Button({
  variant,
  size,
  icon: Icon,
  loading = false,
  disabled,
  className,
  children,
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: ButtonSize; icon?: LucideIcon; loading?: boolean }) {
  const IconOrSpinner = loading ? LoaderCircle : Icon;
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={cx(buttonStyles(variant, size), className)} {...props}>
      {IconOrSpinner && <IconOrSpinner aria-hidden className={cx("size-4 shrink-0", loading && "animate-spin")} />}
      {children}
    </button>
  );
}
