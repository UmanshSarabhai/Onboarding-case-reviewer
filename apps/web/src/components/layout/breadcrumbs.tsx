import { ChevronRight } from "lucide-react";
import { createContext, useContext, useEffect } from "react";
import { Link } from "react-router";

export interface Crumb {
  label: string;
  to?: string;
}

export const BreadcrumbContext = createContext<(crumbs: Crumb[]) => void>(() => {});

/** Sets the top bar's breadcrumbs while the calling page is mounted. Call it from one component per page. */
export function useBreadcrumbs(crumbs: Crumb[]) {
  const setCrumbs = useContext(BreadcrumbContext);
  const key = JSON.stringify(crumbs);
  useEffect(() => {
    setCrumbs(JSON.parse(key));
    return () => setCrumbs([]);
  }, [setCrumbs, key]);
}

export function Breadcrumbs({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex items-center gap-1.5 text-sm">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={index} className="flex min-w-0 items-center gap-1.5">
              {index > 0 && <ChevronRight aria-hidden className="size-4 shrink-0 text-slate-300" />}
              {crumb.to && !last ? (
                <Link to={crumb.to} className="rounded text-slate-500 transition-colors hover:text-slate-900">
                  {crumb.label}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className="truncate font-medium text-slate-900">
                  {crumb.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
