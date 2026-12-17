import Link from "next/link";
import { FileText, ListChecks, Target, UserSearch, Wallet, type LucideIcon } from "lucide-react";

const icons: Record<string, LucideIcon> = {
  prospecting: UserSearch,
  leads: Target,
  quotations: FileText,
  payments: Wallet,
};

export function FollowupCategories({
  tabs,
  current,
  path = "",
  filters,
}: {
  tabs: { key: string; label: string; count: number; more: boolean }[];
  current?: string;
  path?: string;
  filters?: Record<string, string>;
}) {
  return (
    <nav className="followup-tabs" aria-label="Follow-up categories">
      {tabs.map(({ key, label, count, more }) => {
        const Icon = icons[key] ?? ListChecks;
        return (
          <Link
            key={key}
            aria-current={key === current ? "page" : undefined}
            href={path + "?" + new URLSearchParams({ section: key, ...filters })}
          >
            <Icon aria-hidden="true" />
            <span>{label}</span>
            <strong aria-label={count + (more ? " or more" : "") + " open"}>
              {count}
              {more && "+"}
            </strong>
          </Link>
        );
      })}
    </nav>
  );
}
