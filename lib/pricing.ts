import { Decimal } from "decimal.js";
import { Temporal } from "@js-temporal/polyfill";

export const Amount = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export function formatAmount(value: unknown) {
  if (value == null) return "—";
  return new Amount(String(value)).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
export function money(value: unknown) {
  return value == null ? "—" : "LKR " + formatAmount(value);
}
export function decimal(value: string) {
  if (!/^\d{1,13}(\.\d{1,4})?$/.test(value))
    throw new RangeError("Enter a non-negative decimal with at most four decimal places.");
  return new Amount(value);
}
export type PriceInput = {
  quantity: string;
  price: string;
  discount: string;
  percentage: boolean;
  taxRate: string;
};
export function calculate(lines: PriceInput[], discount = "0", advance = "0") {
  if (!lines.length || lines.length > 100) throw new RangeError("Use between 1 and 100 items.");
  const prepared = lines.map((line) => {
    const quantity = decimal(line.quantity);
    if (quantity.isZero()) throw new RangeError("Quantity must be positive.");
    const gross = quantity.mul(decimal(line.price)).toDP(2);
    const rate = decimal(line.discount);
    if (line.percentage && rate.gt(100)) throw new RangeError("Invalid discount.");
    const reduction = (line.percentage ? gross.mul(rate).div(100) : rate).toDP(2);
    const tax = decimal(line.taxRate);
    if (tax.gt(100) || reduction.gt(gross)) throw new RangeError("Check discount and tax.");
    return { gross, reduction, tax, basis: gross.minus(reduction) };
  });
  const total = Amount.sum(...prepared.map((l) => l.basis));
  const orderDiscount = decimal(discount).toDP(2);
  if (orderDiscount.gt(total) || decimal(advance).gt(100))
    throw new RangeError("Invalid document discount or advance.");
  let allocated = new Amount(0),
    through = new Amount(0);
  const items = prepared.map((l) => {
    through = through.plus(l.basis);
    const cumulative = total.isZero() ? new Amount(0) : orderDiscount.mul(through).div(total).toDP(2);
    const share = cumulative.minus(allocated);
    allocated = cumulative;
    const net = l.basis.minus(share);
    const tax = net.mul(l.tax).div(100).toDP(2);
    return {
      gross: l.gross.toFixed(2),
      discount: l.reduction.toFixed(2),
      allocated: share.toFixed(2),
      net: net.toFixed(2),
      tax: tax.toFixed(2),
      total: net.plus(tax).toFixed(2),
    };
  });
  const sum = (key: keyof (typeof items)[number]) => Amount.sum(...items.map((i) => i[key]));
  return {
    items,
    subtotal: sum("gross").toFixed(2),
    discount: sum("discount").plus(orderDiscount).toFixed(2),
    net: sum("net").toFixed(2),
    tax: sum("tax").toFixed(2),
    total: sum("total").toFixed(2),
    advance: sum("total").mul(advance).div(100).toFixed(2),
  };
}
export function anniversary(start: string, months: number, cycle: number) {
  if (!Number.isInteger(months) || months < 1 || !Number.isInteger(cycle) || cycle < 0)
    throw new RangeError("Invalid contract period.");
  return Temporal.PlainDate.from(start)
    .add({ months: months * cycle }, { overflow: "constrain" })
    .toString();
}
