import assert from "node:assert/strict";
import { modules } from "../lib/modules.ts";

export async function verifyPages(request, origin, db) {
  const paths = new Set([
    "dashboard",
    "profile",
    "profile/security",
    "search?q=Test",
    "notifications",
    "admin/teams",
    "admin/branches",
    "admin/users",
    "admin/users/new",
    "admin/roles",
    "admin/settings",
    "admin/audit",
    "admin/system",
    "admin/jobs",
    "approvals",
    "reports",
    "reports/exports",
    "performance",
    "sales/pipeline",
    "followups/calendar",
    "projects/board",
    "renewals/calendar",
    "collections",
    "customers/import",
  ]);
  const user = await db.user.findFirstOrThrow();
  paths.add("performance/employees/" + user.id);
  paths.add("admin/users/" + user.id);
  paths.add("admin/roles/" + (await db.role.findFirstOrThrow()).id);
  const records = await db.workRecord.findMany({ select: { kind: true, id: true, status: true } });
  for (const [kind, mod] of Object.entries(modules)) {
    paths.add(mod.path);
    if (mod.manual !== false) paths.add(mod.path + "/new");
    const row = records.find((r) => r.kind === kind);
    if (row) paths.add(mod.path + "/" + row.id);
  }
  for (const kind of ["invoices", "quotes"]) {
    const row = records.find((r) => r.kind === kind && ["issued", "accepted"].includes(r.status));
    paths.add(kind + "/" + row.id + "/preview");
  }
  const posted = records.find((r) => r.kind === "payments" && r.status === "posted");
  paths.add("payments/" + posted.id + "/preview");
  const registry = await (await request.get(origin + "/api/v1/reports")).json();
  assert.equal(registry.data.length, 16);
  for (const report of registry.data) paths.add("reports/" + report.type);
  const list = Array.from(paths);
  for (let i = 0; i < list.length; i += 3) {
    await Promise.all(
      list.slice(i, i + 3).map(async (path) => {
        const response = await request.get(origin + "/" + path);
        assert.equal(response.status(), 200, path);
        const html = await response.text();
        assert(html.includes("<main") && html.includes("Workspace"), path);
        assert(
          !html.includes('data-dgst="NEXT_REDIRECT') &&
            !html.includes('data-dgst="NEXT_HTTP_ERROR_FALLBACK') &&
            !html.includes("self.__next_error__"),
          path,
        );
        await response.dispose();
      }),
    );
  }
  console.log(paths.size + " authenticated pages rendered, including all registered reports");
}
