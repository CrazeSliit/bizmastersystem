import type { WorkRecord, Prisma } from "./generated/prisma/client.ts";
import type { Tx } from "./identity.ts";
import { Amount, decimal } from "./pricing.ts";
import { check } from "./admin.ts";

export async function billable(tx: Tx, source: Pick<WorkRecord, "id" | "organizationId">) {
  const { id: documentId, organizationId } = source;
  const lines = await tx.documentLine.findMany({
    where: { organizationId, documentId },
    orderBy: { position: "asc" },
  });
  const previous = await tx.documentLine.groupBy({
    by: ["position"],
    where: { organizationId, document: { sourceId: documentId, kind: "invoices", status: "issued" } },
    _sum: { quantity: true, discount: true, allocated: true, net: true, tax: true },
  });
  return lines.map((line) => {
    const used = previous.find((p) => p.position === line.position)?._sum;
    const remaining = new Amount(line.quantity.toString()).minus(used?.quantity?.toString() || 0);
    return { line, remaining, used };
  });
}
export async function invoiceItems(tx: Tx, source: WorkRecord, requested: Map<number, string>) {
  const available = await billable(tx, source);
  const lines: Omit<Prisma.DocumentLineCreateManyInput, "documentId" | "organizationId">[] = [];
  let net = new Amount(0),
    tax = new Amount(0),
    discounts = new Amount(0);
  for (const { line, remaining, used } of available) {
    const count = requested.size ? decimal(requested.get(line.position) || "0") : remaining;
    check(
      count.lte(remaining),
      "An item is already billed. Refresh the order and check the remaining quantities.",
    );
    if (count.isZero()) continue;
    // Round the cumulative share, then subtract previous invoices to retain the last cent.
    const through = count.add(used?.quantity?.toString() || 0);
    function share(key: "discount" | "allocated" | "net" | "tax") {
      return new Amount(line[key].toString())
        .mul(through)
        .div(line.quantity.toString())
        .toDP(2)
        .minus(used?.[key]?.toString() || 0);
    }
    const n = share("net"),
      t = share("tax"),
      d = share("discount"),
      a = share("allocated");
    lines.push({
      productId: line.productId,
      position: line.position,
      sku: line.sku,
      description: line.description,
      unit: line.unit,
      quantity: count.toString(),
      price: line.price,
      taxRate: line.taxRate,
      discount: d.toString(),
      allocated: a.toString(),
      net: n.toString(),
      tax: t.toString(),
      total: n.plus(t).toString(),
      projectRequired: line.projectRequired,
      intervalMonths: line.intervalMonths,
    });
    net = net.add(n);
    tax = tax.add(t);
    discounts = discounts.add(d).add(a);
  }
  check(lines.length, "Choose a billable quantity. This order may already be fully invoiced.");
  return {
    lines,
    totals: {
      subtotal: net.add(discounts).toFixed(2),
      discountTotal: discounts.toFixed(2),
      net: net.toFixed(2),
      tax: tax.toFixed(2),
      total: net.add(tax).toFixed(2),
    },
  };
}
