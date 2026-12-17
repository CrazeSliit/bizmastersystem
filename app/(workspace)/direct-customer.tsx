"use client";

import { useState } from "react";

export function DirectCustomer({
  customers,
  canCreate,
  initialId,
}: {
  customers: { id: string; title: string; number: string }[];
  canCreate: boolean;
  initialId?: string;
}) {
  const [selected, setSelected] = useState(
    customers.find((c) => c.id === initialId)?.id ?? (canCreate ? "new" : ""),
  );
  return (
    <div className="grid2">
      <label>
        Customer
        <select
          name="customerId"
          required
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          {canCreate ? (
            <option value="new">New customer</option>
          ) : (
            <option value="">Choose a customer</option>
          )}
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title} · {c.number}
            </option>
          ))}
        </select>
      </label>
      {selected === "new" && (
        <>
          <label>
            Customer type
            <select name="customerType">
              <option value="business">Business</option>
              <option value="individual">Individual</option>
            </select>
          </label>
          <label>
            Customer name
            <input name="customerName" maxLength={255} required />
          </label>
          <label>
            Phone
            <input name="phone" type="tel" maxLength={255} />
          </label>
          <label>
            Contact name
            <input name="contact" maxLength={255} />
          </label>
          <label>
            Email
            <input name="email" type="email" maxLength={255} />
          </label>
          <details>
            <summary>Possible duplicate</summary>
            <label>
              Reason to keep a possible duplicate
              <input name="reason" maxLength={255} />
            </label>
          </details>
        </>
      )}
    </div>
  );
}
