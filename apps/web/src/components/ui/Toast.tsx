import { CircleCheck, CircleX, Info, type LucideIcon, X } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from "react";

type ToastTone = "success" | "error" | "info";

interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
}

interface Toast extends ToastOptions {
  id: number;
}

const DISMISS_AFTER_MS = 5000;

const ICONS: Record<ToastTone, { icon: LucideIcon; className: string }> = {
  success: { icon: CircleCheck, className: "text-emerald-600" },
  error: { icon: CircleX, className: "text-red-600" },
  info: { icon: Info, className: "text-indigo-600" },
};

const ToastContext = createContext<(toast: ToastOptions) => void>(() => {});

/** Shows a toast in the bottom-right corner for a few seconds. */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => setToasts((current) => current.filter((toast) => toast.id !== id)), []);
  const show = useCallback(
    (toast: ToastOptions) => {
      const id = ++nextId.current;
      setToasts((current) => [...current, { ...toast, id }]);
      setTimeout(() => dismiss(id), DISMISS_AFTER_MS);
    },
    [dismiss],
  );

  return (
    <ToastContext value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map(({ id, title, description, tone = "info" }) => {
          const { icon: Icon, className } = ICONS[tone];
          return (
            <div
              key={id}
              className="pointer-events-auto flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-lg motion-safe:animate-fade-in"
            >
              <Icon aria-hidden className={`mt-0.5 size-5 shrink-0 ${className}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900">{title}</p>
                {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(id)}
                aria-label="Dismiss"
                className="cursor-pointer rounded-md p-0.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
              >
                <X aria-hidden className="size-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext>
  );
}
