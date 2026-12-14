import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

export async function verifyApi(client, origin, db) {
  const base = origin + "/api/v1";
  const path = base + "/prospects";
  const data = { title: "Retry check", source: "contact", priority: "normal", sourceDetails: "API" };
  const headers = { origin, "Idempotency-Key": randomUUID() };
  const create = () => client.post(path, { data, headers });
  const [a, b] = await Promise.all([create(), create()]);
  assert.equal(a.status(), 201, await a.text());
  assert.equal(b.status(), 201, await b.text());
  const result = (await a.json()).data;
  assert.deepEqual((await b.json()).data, result);
  assert.equal(
    (await client.post(path, { data: { ...data, title: "Another title" }, headers })).status(),
    409,
  );
  assert.equal(
    (
      await client.post(path, { headers: { ...headers, origin: "https://example.invalid" }, data })
    ).status(),
    403,
  );
  assert.equal(
    (await client.post(path, { headers, data: { ...data, organizationId: randomUUID() } })).status(),
    422,
  );
  assert.equal((await client.get(path + "?pageSize=101")).status(), 422);
  const list = await (await client.get(path + "?q=Retry")).json();
  assert.equal(list.meta.total, 1);
  assert.equal(list.data[0].id, result.id);
  const record = path + "/" + result.id;
  function change() {
    return client.patch(record, {
      headers: { origin, "Idempotency-Key": randomUUID(), "If-Match": '"1"' },
      data: { ...data, title: "Revised" },
    });
  }
  assert.equal((await change()).status(), 200);
  assert.equal((await change()).status(), 409);
  assert.equal(
    (
      await client.post(record + "/actions/qualify", {
        headers: { origin, "Idempotency-Key": randomUUID() },
        data: { expectedVersion: 2 },
      })
    ).status(),
    200,
  );
  assert.equal((await (await client.get(record)).json()).data.status, "contacted");
  const dashboard = await (await client.get(base + "/dashboard")).json();
  const cards = Object.fromEntries(dashboard.data.map((c) => [c.name, c.value]));
  assert.equal(cards["Receivables"], "LKR 0.00");
  assert.equal(cards["Net collections"], "LKR 4,400.00");
  assert.equal(cards["Booked sales"], "LKR 2,000.00");
  assert.equal(cards["Win rate"], "100.0%");
  assert((await (await client.get(base + "/reports/invoice-summary")).json()).data.rows.length >= 3);
  const { id: roleId } = await db.role.findFirstOrThrow({ where: { name: "Executive" } });
  const where = { roleId, permissionKey: "invoices.export" };
  const reduced = await db.rolePermission.updateMany({ where, data: { scopeType: "team" } });
  assert.equal(reduced.count, 1);
  const download = base + "/reports/invoice-summary?format=csv";
  assert.equal((await client.get(download)).status(), 403);
  await db.rolePermission.updateMany({ where, data: { scopeType: "org" } });
  const contact = await client.post(base + "/customers", {
    headers: { origin, "Idempotency-Key": randomUUID() },
    data: { title: "=2+2", type: "business", consent: "no", source: "contact" },
  });
  assert.equal(contact.status(), 201);
  assert(
    (await (await client.get(base + "/reports/customer-history?format=csv")).text()).includes("'=2+2"),
  );
  console.log(
    "API retries, origin, pagination, version conflicts, transitions and ledger totals passed",
  );
}
