import "server-only";
import { Temporal } from "@js-temporal/polyfill";
import { scope, type Values } from "./records.ts";
import { check } from "./admin.ts";
import type { Tx } from "./identity.ts";
import type { Member } from "./member.ts";
import type { WorkRecord } from "./generated/prisma/client.ts";

// Published default lists are effective through their last local calendar day.
export async function catalogPrices(tx: Tx, member: Member, productIds: string[]) {
  const day = Temporal.Now.plainDateISO(member.organization.timezone).toString();
  const candidates = await tx.documentLine.findMany({
    where: {
      organizationId: member.organizationId,
      productId: { in: productIds },
      document: { ...scope(member, "price-lists"), status: "published" },
    },
    select: { productId: true, price: true, document: { select: { fields: true, number: true } } },
  });
  const prices = new Map<string, { price: string; priority: number; number: string }>();
  for (const line of candidates) {
    const fields = line.document.fields as Values;
    if (fields.start > day || fields.due < day) continue;
    const current = prices.get(line.productId);
    const priority = Number(fields.priority);
    check(
      current?.priority !== priority,
      "Ambiguous price lists. Review overlapping dates and priorities.",
    );
    if (!current || current.priority < priority)
      prices.set(line.productId, {
        priority,
        price: line.price.toString(),
        number: line.document.number,
      });
  }
  return prices;
}
export async function validatePublication(tx: Tx, row: WorkRecord) {
  const { id: documentId, organizationId } = row;
  const lines = await tx.documentLine.findMany({
    where: { organizationId, documentId },
    select: { productId: true, product: { select: { status: true } } },
  });
  check(
    lines.length && lines.every((line) => line.product.status === "published"),
    "All products must be published.",
  );
  if (row.kind !== "price-lists") return;
  const fields = row.fields as Values;
  const existing = await tx.workRecord.findMany({
    where: {
      organizationId,
      kind: row.kind,
      status: "published",
      lines: { some: { productId: { in: lines.map((l) => l.productId) } } },
    },
    select: { fields: true },
  });
  check(
    !existing.some((r) => {
      const prior = r.fields as Values;
      return (
        Number(prior.priority) === Number(fields.priority) &&
        prior.start <= fields.due &&
        prior.due >= fields.start
      );
    }),
    "Another price list covers this product at the same priority. Change the priority or dates.",
  );
}
