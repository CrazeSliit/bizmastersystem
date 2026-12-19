import type { WorkRecord, Prisma } from "./generated/prisma/client.ts";
import type { Tx } from "./identity.ts";
import { Amount, decimal } from "./pricing.ts";
import { check } from "./admin.ts";

type PaymentOrder = Pick<WorkRecord, "id" | "fields" | "amount" | "status">;
export async function orderPayments(
  tx: Tx,
  organizationId: string,
  orders: PaymentOrder[],
  asOf = new Date(),
) {
  const invoices = orders.length
    ? await tx.workRecord.findMany({
        where: {
          organizationId,
          kind: "invoices",
          status: "issued",
          sourceId: { in: orders.map((order) => order.id) },
        },
        select: {
          sourceId: true,
          allocations: {
            where: { effectiveAt: { lte: asOf } },
            select: { amount: true, payment: { select: { number: true } } },
          },
          children: {
            where: { kind: "credit-notes", status: "issued", effectiveAt: { lte: asOf } },
            select: { amount: true },
          },
        },
      })
    : [];
  const totals = new Map(
    orders.map((order) => [
      order.id,
      {
        receipt: (order.fields as Record<string, string>).advanceReceipt,
        advance: new Amount(0),
        received: new Amount(0),
        credits: new Amount(0),
      },
    ]),
  );
  for (const invoice of invoices) {
    const sum = totals.get(invoice.sourceId!)!;
    for (const event of invoice.allocations) {
      // Allocation events include negative entries for reversed receipts.
      const amount = event.amount.toString();
      sum.received = sum.received.plus(amount);
      if (event.payment.number === sum.receipt) sum.advance = sum.advance.plus(amount);
    }
    for (const credit of invoice.children)
      sum.credits = sum.credits.plus(credit.amount?.toString() ?? 0);
  }
  return orders.map((order) => {
    const { advance, received, credits } = totals.get(order.id)!;
    const total = new Amount(order.amount?.toString() ?? 0);
    const due = Amount.max(0, total.minus(received).minus(credits));
    const status =
      order.status === "cancelled"
        ? "cancelled"
        : !total.gt(0)
          ? "no_payment_due"
          : received.gte(total)
            ? "paid_in_full"
            : due.isZero()
              ? "settled_with_credit"
              : received.gt(0)
                ? "partially_paid"
                : "unpaid";
    return { advance, received, due: status === "cancelled" ? null : due, status };
  });
}

export function emptyOrderTotals() {
  return {
    count: 0,
    value: new Amount(0),
    advances: new Amount(0),
    advanceCount: 0,
    received: new Amount(0),
    full: new Amount(0),
    fullCount: 0,
    partialCount: 0,
    due: new Amount(0),
    dueCount: 0,
  };
}
export type OrderTotals = ReturnType<typeof emptyOrderTotals>;

// Keep the same payment rules as each order row, across all matching pages.
export async function orderTotals(
  tx: Tx,
  organizationId: string,
  where: Prisma.WorkRecordWhereInput,
) {
  const all = emptyOrderTotals();
  const sellers = new Map<string, OrderTotals>();
  const asOf = new Date();
  const batch = 500;
  let after: string | undefined;
  while (true) {
    const orders: (PaymentOrder & { ownerId: string })[] = await tx.workRecord.findMany({
      where: {
        AND: [where],
        organizationId,
        kind: "orders",
        id: after ? { gt: after } : undefined,
      },
      orderBy: { id: "asc" },
      take: batch,
      select: { id: true, ownerId: true, fields: true, status: true, amount: true },
    });
    const payments = await orderPayments(tx, organizationId, orders, asOf);
    orders.forEach((order, i) => {
      const seller = sellers.get(order.ownerId) ?? emptyOrderTotals();
      sellers.set(order.ownerId, seller);
      const payment = payments[i];
      for (const sum of [all, seller]) {
        sum.count++;
        if (payment.due === null) continue;
        const value = order.amount?.toString() ?? 0;
        sum.value = sum.value.plus(value);
        sum.received = sum.received.plus(payment.received);
        sum.advances = sum.advances.plus(payment.advance);
        if (payment.advance.gt(0)) sum.advanceCount++;
        if (payment.status === "partially_paid") sum.partialCount++;
        if (payment.status === "paid_in_full") {
          sum.fullCount++;
          sum.full = sum.full.plus(value);
        }
        sum.due = sum.due.plus(payment.due);
        if (payment.due.gt(0)) sum.dueCount++;
      }
    });
    if (orders.length < batch) break;
    after = orders[orders.length - 1].id;
  }
  return { all, sellers };
}

export async function billable(tx: Tx, source: Pick<WorkRecord, "id" | "organizationId">) {
  const { id: documentId, organizationId } = source;
  const lines = await tx.documentLine.findMany({
    where: { organizationId, documentId },
    orderBy: { position: "asc" },
  });
  const previous = await tx.documentLine.groupBy({
    by: ["position"],
    where: {
      organizationId,
      document: { sourceId: documentId, kind: "invoices", status: "issued" },
    },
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
