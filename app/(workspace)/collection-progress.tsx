import Link from "next/link";
import { getDb } from "@/lib/db";
import { orgAccess, type Member } from "@/lib/access";
import { sellerCollections } from "@/lib/performance";
import { money } from "@/lib/pricing";
import { Card, Table, date } from "./shared";

const explanations: Record<string, string> = {
  commissions:
    "Unprocessed receipts have no active commission entry. A published rate covering the payment date is required to calculate commission.",
  payouts:
    "Only approved commissions are ready for a batch. Customer payments do not count as staff payouts.",
  targets:
    "These totals include all receipts. Published targets below use only their own date range.",
  evaluations:
    "Use these results as supporting evidence. Formal evaluations require a locked target and a review.",
  performance:
    "Sales are credited to the order or renewal owner, including payments recorded by Finance.",
};

export async function CollectionProgress({
  member,
  kind,
  employee,
  owners,
}: {
  member: Member;
  kind: string;
  employee?: string;
  owners?: string | { in: string[] };
}) {
  if (!Object.hasOwn(explanations, kind)) return null;
  const db = getDb();
  const seller = typeof owners === "string" ? owners : employee;
  const team = typeof owners === "object" ? new Set(owners.in) : undefined;
  const rows = (await sellerCollections(db, member, seller)).filter(row => !team || team.has(row.id));
  if (!rows.length) return null;
  const commission = kind === "commissions" && orgAccess(member, "commissions.view");
  const payout = kind === "payouts" && orgAccess(member, "commissions.view");
  return (
    <Card title="Payments received by salesperson">
      <small>All-time collections, excluding reversals. {explanations[kind]}</small>
      <Table
        columns={[
          "Salesperson",
          "Sales with payments",
          "Advances",
          "Other payments",
          "Total received",
          ...(commission ? ["Unprocessed receipts"] : []),
          ...(payout ? ["Ready for payout", "Paid to staff"] : []),
          "Last receipt",
        ]}
        rows={rows.map((r) => [
          orgAccess(member, "targets.view") ? (
            <Link key={r.id} href={"/performance/employees/" + r.id}>
              {r.seller}
            </Link>
          ) : (
            r.seller
          ),
          r.sales,
          money(r.advances),
          money(r.other),
          money(r.collected),
          ...(commission ? [r.unprocessed] : []),
          ...(payout ? [money(r.ready), money(r.paid)] : []),
          date(r.latest, member.organization.timezone),
        ])}
      />
      <div className="row">
        <Link href={owners ? "/payments?owner=" + (seller ?? "all") : "/payments"}>View receipts</Link>
        {commission && orgAccess(member, "settings.view") && (
          <Link href="/admin/policies">Commission policies</Link>
        )}
        {commission && orgAccess(member, "settings.create") && (
          <Link className="secondary" href="/admin/policies/new">
            New policy
          </Link>
        )}
      </div>
    </Card>
  );
}
