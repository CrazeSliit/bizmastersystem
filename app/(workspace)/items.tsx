"use client";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { calculate, Amount } from "@/lib/pricing";
type Item = {
  id: string;
  product: string;
  quantity: string;
  discount: string;
  mode: string;
  price: string;
};
export function ItemGrid({
  direct,
  products,
  initial,
  kind,
  packages,
  packageId,
}: {
  direct?: boolean;
  products: { id: string; label: string; price: string; tax: string }[];
  initial: Item[];
  kind: string;
  packages: { id: string; label: string; price: string }[];
  packageId?: string;
}) {
  const priceList = kind === "price-lists";
  const customPrice = priceList || kind === "quotes";
  const [selected, selectPackage] = useState(packageId ?? "");
  function blank(id: string) {
    return { id, product: "", quantity: "1", discount: "0", mode: "fixed", price: "" };
  }
  const [items, set] = useState(initial.length ? initial : [blank("initial")]);
  function change(id: string, patch: Partial<Item>) {
    set((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }
  const selectedProducts = items.map((row) => products.find((p) => p.id === row.product));
  const lines = items.map((row, i) => {
    const product = selectedProducts[i];
    try {
      return calculate([
        {
          price: customPrice ? row.price : (product?.price ?? ""),
          quantity: row.quantity,
          discount: row.discount,
          percentage: row.mode === "percent",
          taxRate: product?.tax ?? "",
        },
      ]).total;
    } catch {
      return null;
    }
  });
  return (
    <section className="stack">
      <h2>Items</h2>
      {kind === "quotes" && !selected && (
        <small>{direct
          ? "Choose a product, then enter a custom unit price for this proposal only."
          : "Adjust the unit price for this quote. The catalog price stays the same."}</small>
      )}
      {(packages.length > 0 || selected) && (
        <label>
          Published package
          <select name="packageId" value={selected} onChange={(e) => selectPackage(e.target.value)}>
            <option value="">Choose individual products</option>
            {packages.map((p) => (
              <option value={p.id} key={p.id}>
                {p.label} · LKR {p.price}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected ? (
        <p>The quote will use the published quantities, prices and discounts for this package.</p>
      ) : (
        <>
          {items.map((r, i) => {
            const product = selectedProducts[i];
            return (
            <div className="line" key={r.id}>
              <label>
                Product
                <select
                  required
                  name="product"
                  value={r.product}
                  onChange={(e) => {
                    const product = e.target.value;
                    change(r.id, {
                      product,
                      price: kind === "quotes" ? products.find(p => p.id === product)?.price ?? "" : r.price,
                    });
                  }}
                >
                  <option value="">Choose product</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} · {p.price}
                    </option>
                  ))}
                </select>
              </label>
              {customPrice && (
                <label className={direct ? "proposal-price" : undefined}>
                  {priceList ? "Price" : direct ? "Custom price (LKR)" : "Unit price (LKR)"}
                  <input
                    required
                    disabled={direct && !r.product}
                    onFocus={direct ? (e) => e.currentTarget.select() : undefined}
                    type="number"
                    name="unitPrice"
                    min="0"
                    step=".0001"
                    value={r.price}
                    onChange={(e) => change(r.id, { price: e.target.value })}
                  />
                </label>
              )}
              {priceList ? (
                <>
                  <input type="hidden" name="quantity" value="1" />
                  <input type="hidden" name="lineDiscount" value="0" />
                  <input type="hidden" name="mode" value="fixed" />
                </>
              ) : (
                <>
                  <label>
                    Quantity
                    <input
                      required
                      type="number"
                      min=".0001"
                      step=".0001"
                      name="quantity"
                      value={r.quantity}
                      onChange={(e) => change(r.id, { quantity: e.target.value })}
                    />
                  </label>
                  <label>
                    Discount
                    <input
                      type="number"
                      min="0"
                      step=".0001"
                      name="lineDiscount"
                      value={r.discount}
                      onChange={(e) => change(r.id, { discount: e.target.value })}
                    />
                  </label>
                  <label>
                    Unit
                    <select
                      name="mode"
                      value={r.mode}
                      onChange={(e) => change(r.id, { mode: e.target.value })}
                    >
                      <option value="fixed">LKR</option>
                      <option value="percent">%</option>
                    </select>
                  </label>
                </>
              )}
              <strong>{lines[i] ?? "—"}</strong>
              <button
                className="icon"
                type="button"
                disabled={items.length === 1}
                aria-label="Remove item"
                onClick={() => set(items.filter((x) => x.id !== r.id))}
              >
                <Trash2 />
              </button>
              {direct && product && (
                <button
                  type="button"
                  className="secondary"
                  disabled={r.price !== "" && new Amount(product.price).eq(r.price)}
                  onClick={() => change(r.id, { price: product.price })}
                >
                  Restore price · LKR {product.price}
                </button>
              )}
            </div>
            );
          })}
          <div className="between">
            <button
              type="button"
              className="secondary"
              onClick={() => set([...items, blank(crypto.randomUUID())])}
            >
              <Plus />
              Add item
            </button>
            <strong>
              Before order discount · LKR{" "}
              {lines.every((n) => n !== null) ? Amount.sum(...lines).toFixed(2) : "—"}
            </strong>
          </div>
        </>
      )}
    </section>
  );
}
