"use client";

import { useState } from "react";

export function DirectCustomer({
  customers,
  canCreate,
  canUpdate,
  initialId,
}: {
  customers: { id: string; title: string; number: string }[];
  canCreate: boolean;
  canUpdate: boolean;
  initialId?: string;
}) {
  const [selected, setSelected] = useState(
    customers.find((c) => c.id === initialId)?.id ?? (canCreate ? "new" : ""),
  );
  const [businessName, setBusinessName] = useState("");
  return (
    <div className="grid2">
      <label>
        Customer
        <select
          name="customerId"
          required
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            setBusinessName("");
          }}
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
            Business name
            <textarea
              name="businessName"
              rows={2}
              maxLength={255}
              autoComplete="organization"
              placeholder="Leave blank for an individual"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
            />
          </label>
          <label>
            Customer name
            <input name="customerName" maxLength={255} required={!businessName.trim()} />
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
        </>
      )}
      {(selected === "new" || (selected && canUpdate)) && (
        <label key={selected} style={{ gridColumn: "1 / -1" }}>
          Customer note
          <textarea
            name="customerNote"
            rows={3}
            maxLength={3000}
            placeholder={selected === "new"
              ? "Add a note to the customer record"
              : "Add to this customer's existing notes"}
          />
        </label>
      )}
      {selected === "new" && (
        <details>
          <summary>Possible duplicate</summary>
          <label>
            Reason to keep a possible duplicate
            <input name="reason" maxLength={255} />
          </label>
        </details>
      )}
    </div>
  );
}
