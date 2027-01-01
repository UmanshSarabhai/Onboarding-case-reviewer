import { type KeyboardEvent, type ReactNode, useId } from "react";
import { cx } from "./cx";

export interface Tab {
  id: string;
  label: string;
  count?: number;
}

/** Controlled tabs: renders the tab list and `children` as the selected tab's panel. Arrow keys, Home and End move between tabs. */
export function Tabs({
  label,
  tabs,
  value,
  onChange,
  children,
}: {
  label: string;
  tabs: Tab[];
  value: string;
  onChange: (id: string) => void;
  children: ReactNode;
}) {
  const baseId = useId();
  const tabId = (id: string) => `${baseId}-tab-${id}`;

  const onKeyDown = (event: KeyboardEvent) => {
    const index = tabs.findIndex((tab) => tab.id === value);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = tabs[(next + tabs.length) % tabs.length];
    onChange(tab.id);
    document.getElementById(tabId(tab.id))?.focus();
  };

  return (
    <div>
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className="flex gap-6 overflow-x-auto border-b border-slate-200">
        {tabs.map((tab) => {
          const selected = tab.id === value;
          return (
            <button
              key={tab.id}
              id={tabId(tab.id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${baseId}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
              className={cx(
                "-mb-px flex cursor-pointer items-center gap-2 border-b-2 px-1 pb-3 text-sm font-medium whitespace-nowrap transition-colors",
                selected ? "border-indigo-600 text-indigo-600" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700",
              )}
            >
              {tab.label}
              {tab.count !== undefined && (
                <span className={cx("rounded-full px-2 py-0.5 text-xs", selected ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-600")}>
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div id={`${baseId}-panel`} role="tabpanel" aria-labelledby={tabId(value)} className="pt-6">
        {children}
      </div>
    </div>
  );
}
