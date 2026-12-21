import "server-only";
import { getDb } from "./db";
import { currentGrant } from "./member";
import { orgAccess, type Member } from "./access";
import type { Prisma } from "./generated/prisma/client";

export const stages = ["prospects", "leads", "quotes", "orders"];
export const finance = ["invoices", "payments", "credit-notes", "commissions", "payouts"];
export const domains = [
  ...stages,
  ...finance,
  "activities",
  "followups",
  "projects",
  "customers",
  "contracts",
  "renewals",
  "targets",
  "evaluations",
];

export function canMonitor(member: Member) {
  const admins = member.assignments.filter(
    (a) => a.role.isSystem && a.role.name === "System administrator" && a.scopeType === "org",
  );
  return (
    admins.length > 0 &&
    [...domains, "users", "reports"].every((kind) =>
      orgAccess({ ...member, assignments: admins }, kind + ".view"),
    )
  );
}

export function salespersonRoster(organizationId: string): Prisma.UserWhereInput {
  return {
    organizationId,
    assignments: {
      some: {
        ...currentGrant(),
        role: {
          isSystem: true,
          name: "Salesperson",
          status: "active",
          archivedAt: null,
        },
      },
    },
  };
}

export async function dashboardSalespeople(organizationId: string) {
  return getDb().user.findMany({
    where: salespersonRoster(organizationId),
    select: { id: true, displayName: true, normalizedEmail: true },
    orderBy: [{ displayName: "asc" }, { id: "asc" }],
  });
}

// Resolve the roster on the server for both the overview and its record lists.
// An unknown ID must never fall back to an unfiltered organization-wide list.
export async function resolveSalesTeam(member: Member, id?: string) {
  if (!canMonitor(member)) return null;
  const people = await dashboardSalespeople(member.organizationId);
  const seller = people.find((person) => person.id === id);
  if (id && id !== "all" && !seller) return null;
  const ownerId = seller?.id ?? { in: people.map((person) => person.id) };
  return {
    people,
    seller,
    ownerId,
    label: seller?.displayName ?? "All salespeople",
  };
}

// Finance may record receipts and invoices on a salesperson's behalf.
// Always combine this filter with the caller's own record permissions.
export function teamRecordFilter(
  kind: string,
  ownerId: string | { in: string[] },
): Prisma.WorkRecordWhereInput {
  const sale = { kind: { in: ["orders", "renewals"] }, ownerId };
  switch (kind) {
    case "invoices":
      return { source: sale };
    case "payments":
    case "credit-notes":
      return { source: { kind: "invoices", source: sale } };
    case "contracts":
      return { source: { kind: "orders", ownerId } };
    case "payouts":
      return { payoutItems: { some: { commission: { ownerId } } } };
    default:
      return { ownerId };
  }
}
