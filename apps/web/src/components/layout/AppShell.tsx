import { FilePlus, FolderOpen, Info, type LucideIcon, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { cx } from "../ui/cx";
import { BreadcrumbContext, Breadcrumbs, type Crumb } from "./breadcrumbs";

function NavItem({ to, icon: Icon, label, active }: { to: string; icon: LucideIcon; label: string; active: boolean }) {
  return (
    <Link
      to={to}
      aria-current={active ? "page" : undefined}
      className={cx(
        "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
        active ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
      )}
    >
      <Icon aria-hidden className={cx("size-4", active ? "text-indigo-600" : "text-slate-400")} />
      {label}
    </Link>
  );
}

export function AppShell() {
  const [crumbs, setCrumbs] = useState<Crumb[]>([]);
  const { pathname } = useLocation();
  const creating = pathname === "/cases/new";

  return (
    <BreadcrumbContext value={setCrumbs}>
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>
      <div className="flex min-h-screen">
        <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white">
          <Link to="/" className="flex h-14 items-center gap-2.5 border-b border-slate-100 px-5">
            <span className="flex size-7 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <ShieldCheck aria-hidden className="size-4" />
            </span>
            <span className="text-sm leading-tight font-semibold text-slate-900">Onboarding Case Reviewer</span>
          </Link>
          <nav aria-label="Main" className="flex flex-1 flex-col gap-1 p-3">
            <NavItem to="/" icon={FolderOpen} label="Cases" active={!creating} />
            <NavItem to="/cases/new" icon={FilePlus} label="New case" active={creating} />
          </nav>
          <p className="m-3 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <Info aria-hidden className="mt-px size-3.5 shrink-0 text-slate-400" />
            Synthetic data only · no real banking actions
          </p>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-10 flex h-14 items-center border-b border-slate-200 bg-white/80 px-8 backdrop-blur">
            <Breadcrumbs crumbs={crumbs} />
          </header>
          <main id="content" className="flex-1 px-8 py-8">
            <div className="mx-auto max-w-[1200px]">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </BreadcrumbContext>
  );
}
