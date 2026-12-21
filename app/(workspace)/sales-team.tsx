import Link from "next/link";
import { Avatar, staffPhotos } from "./avatar";
import { UsersRound } from "lucide-react";
import { businessQuery, type dashboardFilters } from "./dashboard-filters";
import type { Params } from "./shared";
import styles from "./sales-team.module.css";

type Filters = ReturnType<typeof dashboardFilters>;

export function teamDashboardHref(filters: Filters, id?: string, params?: Params) {
  const query = businessQuery(filters, id);
  for (const key of ["project", "quotes", "orders"])
    if (params?.[key]) query.set(key, params[key]);
  return "/dashboard/business-performance?" + query;
}

export async function SalesTeam({
  organizationId,
  people,
  filters,
  params,
}: {
  organizationId: string;
  people: { id: string; displayName: string; normalizedEmail: string }[];
  filters: Filters;
  params?: Params;
}) {
  const photos = await staffPhotos(organizationId, people);
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const person of people) {
    if (names.has(person.displayName)) duplicates.add(person.displayName);
    names.add(person.displayName);
  }
  return (
    <nav className={styles.team} aria-label="Salesperson dashboards">
      <h2>Sales team</h2>
      <div>
        <Link
          href={teamDashboardHref(filters, undefined, params)}
          prefetch={false}
          aria-current={params && (!params.seller || params.seller === "all") ? "page" : undefined}
        >
          <UsersRound aria-hidden="true" /> All salespeople ({people.length})
        </Link>
        {people.map((person) => (
          <Link
            key={person.id}
            href={teamDashboardHref(filters, person.id, params)}
            prefetch={false}
            aria-current={params?.seller === person.id ? "page" : undefined}
          >
            <span aria-hidden="true"><Avatar name={person.displayName} photo={photos.get(person.id)} /></span>
            {person.displayName}
            {duplicates.has(person.displayName) && " · " + person.normalizedEmail}
          </Link>
        ))}
      </div>
    </nav>
  );
}
