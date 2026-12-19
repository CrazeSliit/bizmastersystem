import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { commercialWrite, balance } from "../lib/commerce.ts";
import { orderPayments, orderTotals } from "../lib/invoicing.ts";
import { crmWrite, assign } from "../lib/records.ts";
import { serial } from "../lib/transaction.ts";
import { runNext } from "../lib/jobs.ts";
import { collaborate, imageData } from "../lib/collaboration.ts";
import { adminWrite } from "../lib/admin.ts";
import { scope, localTime } from "../lib/records.ts";
import { Temporal } from "@js-temporal/polyfill";
import { activeMember } from "../lib/member.ts";
import { orgAccess, can } from "../lib/permissions.ts";
import { sellerCollections, salespersonProgress, targetProgress } from "../lib/performance.ts";
import { stageSuggestions, followupSections, scheduledSection } from "../lib/followups.ts";

export async function lifecycle(db) {
  const getMember = (id) =>
    db.user.findUniqueOrThrow({
      where: { id },
      include: {
        organization: true,
        assignments: { include: { role: { include: { permissions: true } } } },
      },
    });
  const actor = await getMember((await db.user.findFirstOrThrow()).id);
  const { organizationId, primaryBranchId } = actor;
  const approver = await db.user.create({
    data: {
      organizationId,
      primaryBranchId,
      displayName: "Test reviewer",
      normalizedEmail: "reviewer@example.invalid",
      authSubject: randomUUID(),
      status: "active",
    },
  });
  await db.userRoleAssignment.create({
    data: {
      organizationId,
      userId: approver.id,
      roleId: actor.assignments.find((a) => a.role.name === "Executive").role.id,
      scopeType: "org",
    },
  });
  const reviewer = await getMember(approver.id);
  async function employee(name, roleName) {
    const user = await db.user.create({
      data: {
        organizationId,
        primaryBranchId,
        displayName: name,
        normalizedEmail: name + "@example.invalid",
        authSubject: randomUUID(),
        status: "active",
      },
    });
    const role = await db.role.findFirstOrThrow({ where: { organizationId, name: roleName } });
    await db.userRoleAssignment.create({
      data: { organizationId, userId: user.id, roleId: role.id, scopeType: "org" },
    });
    return activeMember(db, user.authSubject);
  }
  const salesperson = await employee("sales-one", "Salesperson");
  const administrator = await employee("catalog-admin", "System administrator");
  const restrictedRole = await db.role.findFirstOrThrow({ where: { organizationId, name: "Finance" } });
  const invite = new FormData();
  for (const [key, value] of Object.entries({
    action: "users.invite", email: "blocked@example.invalid", name: "Blocked grant",
    branchId: primaryBranchId, initialRole: restrictedRole.id,
  })) invite.set(key, value);
  await assert.rejects(serial(db, tx => adminWrite(tx, administrator, invite)), /cannot assign/);
  assert.equal(await db.user.count({where:{normalizedEmail:"blocked@example.invalid"}}), 0);
  invite.set("initialRole", "Project officer");
  await assert.rejects(serial(db, tx => adminWrite(tx, administrator, invite)), /cannot assign/);
  invite.set("initialRole", "Creative Forge");
  invite.set("email", "creative-staff@example.invalid");
  await serial(db, tx => adminWrite(tx, administrator, invite));
  const creativeStaff = await db.user.findFirstOrThrow({
    where: { normalizedEmail: "creative-staff@example.invalid" },
    include: { assignments: { include: { team: true, role: true } } },
  });
  assert.equal(creativeStaff.assignments.length, 1);
  assert.equal(creativeStaff.assignments[0].role.name, "Project officer");
  assert.equal(creativeStaff.assignments[0].scopeType, "team");
  assert.equal(creativeStaff.assignments[0].team.name, "Creative Forge");
  for (const kind of ["prospects", "leads", "activities", "followups", "orders", "quotes", "invoices", "payments", "credit-notes", "commissions", "payouts", "reports"]) {
    assert(orgAccess(administrator, kind + ".view"));
    for (const action of ["create", "update", "approve", "export"])
      assert(!can(administrator, kind + "." + action));
  }
  const manager = await employee("manager", "Sales manager");
  const finance = await employee("finance", "Finance");
  const checker = await employee("checker", "Finance");
  const operations = await employee("operations", "Back office");
  function responsible(kind) {
    if (kind === "products") return administrator;
    if (["quotes", "followups", "leads"].includes(kind)) return salesperson;
    if (["invoices", "payments", "credit-notes", "payouts", "commissions"].includes(kind))
      return finance;
    if (["orders", "contracts", "projects", "renewals"].includes(kind)) return operations;
    if (["targets", "evaluations"].includes(kind)) return manager;
    return actor;
  }
  assert.equal(
    await db.workRecord.count({ where: scope({ ...reviewer, assignments: [] }, "customers") }),
    0,
  );
  const forbidden = new FormData();
  forbidden.set("action", "users.disable");
  forbidden.set("version", actor.version);
  forbidden.set("id", actor.id);
  await assert.rejects(
    serial(db, (tx) => adminWrite(tx, actor, forbidden)),
    /another administrator/,
  );
  await assert.rejects(
    imageData(new File(["invalid image"], "test.png", { type: "image/png" })),
    /valid/,
  );
  await assert.rejects(
    imageData(new File([new Uint8Array(750001)], "test.jpg", { type: "image/jpeg" })),
    /750/,
  );
  const today = Temporal.Now.plainDateISO(actor.organization.timezone);
  const due = today.add({ days: 10 }).toString();
  const original = await db.workRecord.findFirstOrThrow({ where: { kind: "leads" } });
  const fetchRow = (id) => db.workRecord.findUniqueOrThrow({ where: { id } });
  async function write(values, member = actor) {
    const form = new FormData();
    for (const [key, value] of Object.entries(values))
      for (const item of [value].flat()) form.append(key, item);
    const method =
      values.action === "assign"
        ? assign
        : ["prospects", "leads", "followups", "activities"].includes(values.kind)
          ? crmWrite
          : commercialWrite;
    const path = await serial(db, (tx) => method({ tx, member, request: randomUUID() }, form));
    return fetchRow(path.replace(/\/edit$/, "").split("/").at(-1));
  }
  const save = (kind, fields) =>
    write({ kind, action: "save", title: "Test " + kind, ...fields }, responsible(kind));
  const move = (r, next, extra = {}, who = responsible(r.kind)) =>
    write({ kind: r.kind, id: r.id, version: r.version, action: "transition", next, ...extra }, who);
  const delegate = (row, who) =>
    write(
      {
        kind: row.kind,
        id: row.id,
        version: row.version,
        action: "assign",
        ownerId: salesperson.id,
        reason: "Test delegation",
      },
      who,
    );
  await delegate(await fetchRow(original.customerId), manager);
  assert.deepEqual(await stageSuggestions(db, salesperson), []);
  let lead = await delegate(original, manager);
  const suggestions = () => stageSuggestions(db, salesperson);
  const section = (key) => followupSections.find((tab) => tab.key === key);
  const scheduled = (user, key, id) =>
    db.workRecord.count({
      where: { id, AND: [scope(user, "followups"), scheduledSection(section(key))] },
    });
  assert.deepEqual(
    (await suggestions()).map((item) => item.id),
    [lead.id],
  );
  await assert.rejects(move(lead, "won"), /unavailable/);
  async function approve(row) {
    const pending = await move(row, "pending_approval");
    assert.match(pending.fields.approvalDigest, /^[a-f0-9]{64}$/);
    await assert.rejects(move(pending, "approved"), /different approver/);
    return move(pending, "approved", {}, responsible(row.kind) === finance ? checker : reviewer);
  }
  const task = await save("followups", {
    sourceId: lead.id,
    type: "call",
    priority: "normal",
    due: due + "T10:00",
  });
  assert.deepEqual(await suggestions(), []);
  assert.equal(await scheduled(salesperson, "leads", task.id), 1);
  assert.equal(await scheduled(salesperson, "payments", task.id), 0);
  await db.job.updateMany({
    where: { recordId: task.id },
    data: { scheduledAt: new Date(Date.now() - 60000) },
  });
  const claims = await Promise.all([runNext(), runNext()]);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(await db.notification.count({ where: { href: "/followups/" + task.id } }), 1);
  await move(task, "completed", { outcome: "interested" });
  assert.deepEqual(await suggestions(), []);
  lead = await move(lead, "discovery");
  assert.equal((await suggestions())[0].action, "Confirm requirements");
  await assert.rejects(move(task, "completed", { outcome: "duplicate" }));
  await assert.rejects(save("activities", { sourceId: lead.id }), /recorded automatically/);
  assert.equal(await db.workRecord.count({ where: { kind: "activities" } }), 1);
  const fields = {
    category: "IT",
    amount: "1200",
    type: "recurring",
  };
  for (const member of [salesperson, manager, reviewer]) {
    await assert.rejects(
      write({ kind: "products", action: "save", title: "Test products", ...fields }, member),
      /permission to create products/,
    );
  }
  const monthly = await save("products", { ...fields, title: "Monthly service" });
  assert.equal(monthly.fields.taxRate, "0");
  await move(monthly, "published");
  const untaxed = await save("quotes", {
    sourceId: lead.id,
    product: monthly.id,
    quantity: "1",
    terms: "Monthly",
    due,
  });
  assert.equal(untaxed.amount.toString(), "1200");
  assert.equal(monthly.fields.months, "1");
  assert.equal(monthly.fields.project, "no");
  const product = await move(
    await save("products", { ...fields, taxRate: "10", months: "12", project: "yes" }),
    "published",
  );
  assert.equal(product.code, null);
  assert.equal(product.fields.unit, undefined);
  assert.match(product.number, /^PRD-/);
  for (const [kind, data] of [
    ["products", fields],
    ["packages", { code: "ADMIN", quantity: "1", product: product.id }],
    ["price-lists", { start: today.toString(), due, priority: "5", unitPrice: "1100", quantity: "1", product: product.id }],
  ]) {
    const input = { kind, action: "save", title: "Admin " + kind, ...data };
    await assert.rejects(write(input, salesperson));
    const draft = await write(input, administrator);
    if (kind === "packages")
      await assert.rejects(move(draft, "published", {}, manager), /Invalid transition/);
    const live = await move(draft, "published", {}, administrator);
    await assert.rejects(move(live, "draft", {}, salesperson));
    const reopened = await move(live, "draft", {}, administrator);
    const changed = await write({
      ...input, id: reopened.id, version: reopened.version, title: "Updated " + kind,
    }, administrator);
    const published = await move(changed, "published", {}, administrator);
    assert.equal(published.title, "Updated " + kind);
    await move(published, "retired", {}, administrator);
  }
  const list = () =>
    save("price-lists", {
      start: today.toString(),
      due,
      priority: "1",
      unitPrice: "1000",
      quantity: "1",
      product: product.id,
    });
  const activeList = await move(await list(), "published");
  await assert.rejects(move(await list(), "published"), /same priority/);
  const bundle = await move(
    await approve(await save("packages", { code: "B1", quantity: "2", product: product.id })),
    "published",
  );
  assert.equal(bundle.amount.toString(), "2200");
  await move(activeList, "retired");
  async function accept(sourceId) {
    const quote = await save("quotes", { sourceId, packageId: bundle.id, terms: "Test terms", due });
    assert.equal(quote.amount.toString(), "2200");
    await assert.rejects(move(quote, "pending_approval"), /Invalid transition/);
    const sent = await move(quote, "sent", { evidence: "Test delivery" });
    const attempts = await Promise.allSettled(
      [1, 2].map(() => move(sent, "accepted", { evidence: "Test acceptance" })),
    );
    assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
    const accepted = attempts.find((r) => r.status === "fulfilled").value;
    await assert.rejects(move(sent, "accepted", { evidence: "Duplicate" }));
    return accepted;
  }
  const order = await accept(lead.id);
  assert.equal(order.kind, "orders");
  assert.equal((await fetchRow(lead.id)).status, "won");
  const draft = await save("invoices", { sourceId: order.id, terms: "Test", due });
  const duplicate = await save("invoices", { sourceId: order.id, terms: "Duplicate", due });
  const issues = await Promise.allSettled([draft, duplicate].map((row) => move(row, "issued")));
  assert.equal(issues.filter((r) => r.status === "fulfilled").length, 1);
  const invoice = issues.find((r) => r.status === "fulfilled").value;
  await assert.rejects(move(invoice.id === draft.id ? duplicate : draft, "issued"), /already billed/);
  const payment = (sourceId, amount) =>
    save("payments", {
      sourceId,
      amount,
      method: "cash",
      code: randomUUID(),
      received: "2025-01-01T00:00",
    });
  const p = await payment(invoice.id, "100");
  assert.equal((await balance(db, invoice)).due.toString(), "2200");
  const posted = await move(p, "posted");
  assert.equal((await balance(db, invoice)).due.toString(), "2100");
  const credit = await approve(
    await save("credit-notes", { sourceId: invoice.id, amount: "20", justification: "Test adjustment" }),
  );
  await assert.rejects(move(invoice, "void", { reason: "Test" }), /Reverse payments/);
  await move(posted, "reversed", { reason: "Test" });
  assert.equal((await balance(db, invoice)).due.toString(), "2200");
  const payments = await Promise.all([payment(invoice.id, "2200"), payment(invoice.id, "2200")]);
  const concurrent = await Promise.allSettled(payments.map((r) => move(r, "posted")));
  assert.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1);
  const settled = concurrent.find((r) => r.status === "fulfilled").value;
  assert.equal((await balance(db, invoice)).due.toString(), "0");
  await assert.rejects(move(credit, "issued"), /Outstanding/);
  console.log("Follow-ups, approval, quote acceptance, billing and concurrent payment checks passed");
  await move(order, "handed_over", { evidence: "Test operations receipt" });
  const project = await save("projects", {
    sourceId: order.id,
    start: today.toString(),
    due,
    priority: "normal",
    criteria: "Handover",
    tasks: "Delivery",
  });
  const active = await move(project, "active");
  await assert.rejects(move(active, "awaiting_acceptance"), /required task/);
  const ready = await move(await move(active, "tasks", { task: "0" }), "awaiting_acceptance");
  assert.equal((await move(ready, "closed", { evidence: "Test signoff" })).status, "closed");
  await move(
    await save("policies", {
      type: "renewal",
      leadDays: "365",
      start: today.toString(),
      due: today.add({ years: 2 }).toString(),
    }),
    "published",
  );
  const contract = await move(
    await save("contracts", { sourceId: order.id, start: today.toString(), terms: "Yearly" }),
    "active",
  );
  await db.job.updateMany({
    where: { recordId: contract.id, type: "renewal" },
    data: { scheduledAt: new Date(Date.now() - 10000) },
  });
  assert(await runNext());
  const renewal = await db.workRecord.findFirstOrThrow({
    where: { kind: "renewals", sourceId: contract.id },
  });
  await assert.rejects(move(contract, "generate"));
  await delegate(renewal, operations);
  const accepted = await accept(renewal.id);
  const waiting = await move(accepted, "awaiting_activation");
  await assert.rejects(move(waiting, "renewed"), /Invoice/);
  for (const units of ["0.75", "1.25"]) {
    const nextInvoice = await move(
      await save("invoices", { sourceId: waiting.id, terms: "Test", due, "bill-1": units }),
      "issued",
    );
    await move(await payment(nextInvoice.id, nextInvoice.amount.toString()), "posted");
  }
  await move(waiting, "renewed");
  assert.equal(await db.contractPeriod.count(), 2);
  await move(
    await save("policies", { type: "commission", rate: "5", start: today.toString(), due }),
    "published",
  );
  const commission = await approve(await save("commissions", { sourceId: settled.id }));
  assert.equal(commission.amount.toString(), "100");
  const batch = await approve(
    await save("payouts", { commission: commission.id, start: today.toString(), due }),
  );
  await move(batch, "paid", { evidence: "Test only" });
  assert.equal((await fetchRow(commission.id)).status, "paid");
  await assert.rejects(
    save("payouts", { commission: commission.id, start: today.toString(), due }),
    /unavailable/,
  );
  await assert.rejects(move(settled, "reversed", { reason: "Test" }), /payout/);
  console.log("Project acceptance, contract activation, renewal and payout checks passed");
  const opportunity = await save("leads", {
    sourceId: lead.customerId,
    title: "Delivery test",
    amount: "1200",
    source: "contact",
    priority: "normal",
    probability: "80",
  });
  const design = await move(
    await save("products", {
      ...fields,
      category: "BIZ Creative Forge",
      title: "Brand design",
      amount: "600",
    }),
    "published",
  );
  const direct = await save("quotes", {
    sourceId: opportunity.id,
    product: [monthly.id, design.id],
    quantity: ["0.5", "1"],
    terms: "Delivery",
    due,
  });
  // Existing submissions must remain usable after removing the internal quote review.
  const legacy = await db.workRecord.update({
    where: { id: direct.id },
    data: { status: "pending_approval", fields: { ...direct.fields, requester: salesperson.id } },
  });
  const delivery = await move(legacy, "accepted", { evidence: "Customer confirmed" });
  assert.equal(delivery.fields.operationsTeams, "Tech Hub, Creative Forge");
  assert.equal(await db.workRecord.count({ where: { sourceId: delivery.id, kind: "projects" } }), 0);
  const receipt = { method: "cash", amount: "400", code: randomUUID() };
  await assert.rejects(move(delivery, "handed_over", { evidence: "Unpaid" }), /advance/);
  await assert.rejects(move(delivery, "advance_received", receipt, operations), /assigned salesperson/);
  await assert.rejects(
    move(delivery, "advance_received", { ...receipt, amount: "1300" }, salesperson),
    /exceeds/,
  );
  const handed = await move(delivery, "advance_received", receipt, salesperson);
  const [advanceSummary] = await orderPayments(db, organizationId, [handed]);
  assert.equal(advanceSummary.status, "partially_paid");
  assert.equal(advanceSummary.advance.toString(), "400");
  assert.equal(advanceSummary.due.toString(), "800");
  const paymentTotals = async () => (await orderTotals(db,organizationId,{id:delivery.id})).all;
  const depositSummary = await paymentTotals();
  assert.equal(depositSummary.advances.toString(),"400");
  assert.equal(depositSummary.due.toString(),"800");
  assert.equal(depositSummary.fullCount,0);
  assert.equal(handed.status, "handed_over");
  const [collections] = await sellerCollections(db, administrator, salesperson.id);
  assert.equal(Number(collections.advances), 400);
  assert.equal(Number(collections.collected), 400 + Number(collections.other));
  assert.equal(Number(collections.ready), 0);
  assert.deepEqual(await sellerCollections(db, salesperson), []);
  const liveTarget = await move(await save("targets", {
    metric: "payments", start: today.toString(), due, ownerId: salesperson.id, amount: "10000",
    goal: "12000.50",
  }), "published");
  const progress = await targetProgress(db, administrator, liveTarget);
  assert.equal(Number(progress.actual), Number(collections.collected));
  assert.equal(progress.attainment, (Number(collections.collected) / 100).toFixed(2) + "%");
  const zone = salesperson.organization.timezone;
  const targetRange = {
    end: today.toString(),
    window: {
      gte: localTime(today.toString(), zone),
      lt: localTime(today.add({ days: 1 }).toString(), zone),
    },
  };
  const ownProgress = await salespersonProgress(db, salesperson, targetRange);
  assert.equal(ownProgress.target.id, liveTarget.id);
  assert.equal(ownProgress.actual, progress.actual);
  assert.equal(ownProgress.attainment, progress.attainment);
  assert.equal(ownProgress.goalGap, Math.max(0, 12000.50 - Number(progress.actual)).toFixed(2));
  assert.equal(await salespersonProgress(db, administrator, targetRange), null);
  assert.equal((await salespersonProgress(db, salesperson, {
    end: due, window: { gte: liveTarget.dueAt, lt: localTime(today.add({ days: 11 }).toString(), zone) },
  })).target, null);
  await assert.rejects(move(delivery, "advance_received", receipt, salesperson));
  const linked = (kind) => db.workRecord.findFirstOrThrow({ where: { kind, sourceId: delivery.id } });
  const bill = await linked("invoices");
  assert.equal((await balance(db, bill)).due.toString(), "800");
  assert.equal((await suggestions()).find((item) => item.id === handed.id)?.outstanding, "800.00");
  const assignedProjects = await db.workRecord.findMany({
    where: { sourceId: delivery.id, kind: "projects" },
    include: { team: true },
  });
  assert.equal(assignedProjects.length, 2);
  const shared = assignedProjects.find((p) => p.team.name === "Tech Hub");
  const creative = assignedProjects.find((p) => p.team.name === "Creative Forge");
  assert.match(shared.fields.tasks, /Monthly service/);
  assert.doesNotMatch(shared.fields.tasks, /Brand design/);
  assert.match(creative.fields.tasks, /Brand design/);
  assert.doesNotMatch(creative.fields.tasks, /Monthly service/);
  const techOnly = {
    ...operations,
    assignments: operations.assignments.map((a) => ({ ...a, scopeType: "team", teamId: shared.teamId })),
  };
  await assert.rejects(move(creative, "active", {}, techOnly));
  // Test early settlement and delivery without changing the later reporting fixtures.
  await assert.rejects(
    serial(db, async (tx) => {
      const apply = async (row, member, next, extra = {}) => {
        const form = new FormData();
        for (const [name, value] of Object.entries({
          kind: row.kind,
          id: row.id,
          version: row.version,
          action: "transition",
          next,
          ...extra,
        }))
          form.set(name, String(value));
        await commercialWrite({ tx, member, request: randomUUID() }, form);
        return tx.workRecord.findUniqueOrThrow({ where: { id: row.id } });
      };
      const paid = await apply(handed, salesperson, "balance_received", {
        ...receipt,
        amount: "800",
        code: randomUUID(),
      });
      assert.equal(paid.status, "handed_over");
      const [early] = await orderPayments(tx, organizationId, [paid]);
      assert.equal(early.status, "paid_in_full");
      assert.equal(early.advance.toString(), "400");
      assert.equal(early.received.toString(), "1200");
      assert.equal((await balance(tx, bill)).due.toString(), "0");
      for (const project of assignedProjects) {
        const active = await apply(project, operations, "active");
        await apply(active, operations, "closed", { evidence: "Delivered" });
      }
      assert.equal(
        await tx.workRecord.count({ where: { kind: "followups", sourceId: delivery.id } }),
        0,
      );
      throw new Error("Early settlement verified");
    }),
    /Early settlement verified/,
  );
  await assert.rejects(
    move(handed, "balance_received", { ...receipt, amount: "801", code: randomUUID() }, salesperson),
    /exceeds/,
  );
  await move(handed, "balance_received", { ...receipt, amount: "200", code: randomUUID() }, salesperson);
  assert.equal((await suggestions()).find((item) => item.id === handed.id)?.outstanding, "600.00");
  assert.equal(
    await db.workRecord.count({ where: { ...scope(operations, "projects"), id: shared.id } }),
    1,
  );
  assert.equal(await db.workRecord.count({ where: { kind: "followups", sourceId: delivery.id } }), 0);
  const started = await move(shared, "active", {}, techOnly);
  await move(started, "closed", { evidence: "Delivered" }, techOnly);
  assert.equal((await fetchRow(delivery.id)).status, "handed_over");
  assert.equal(await db.workRecord.count({ where: { kind: "followups", sourceId: delivery.id } }), 0);
  await move(await move(creative, "active"), "closed", { evidence: "Design delivered" });
  assert.equal(await db.workRecord.count({ where: { kind: "followups", sourceId: delivery.id } }), 1);
  const collection = await linked("followups");
  assert.equal(await scheduled(salesperson, "payments", collection.id), 1);
  assert.equal(await scheduled(salesperson, "quotations", collection.id), 0);
  await assert.rejects(move(collection, "completed", { outcome: "Paid" }), /Record the payment/);
  assert.equal(collection.ownerId, salesperson.id);
  assert.match(collection.title, /600.00/);
  const finished = await fetchRow(delivery.id);
  assert.equal(finished.status, "completed");
  const partial = await move(
    finished,
    "balance_received",
    { ...receipt, code: randomUUID() },
    salesperson,
  );
  assert.match((await fetchRow(collection.id)).title, /200.00/);
  await move(
    partial,
    "balance_received",
    { ...receipt, amount: "200", code: randomUUID() },
    salesperson,
  );
  assert.equal((await fetchRow(collection.id)).status, "completed");
  assert.equal((await balance(db, bill)).due.toString(), "0");
  const finalSummary = await paymentTotals();
  assert.equal(finalSummary.advances.toString(),"400");
  assert.equal(finalSummary.received.toString(),"1200");
  assert.equal(finalSummary.full.toString(),"1200");
  assert.equal(finalSummary.fullCount,1);
  assert.equal(finalSummary.dueCount,0);
  console.log("Customer acceptance, advance, shared project and salesperson collection passed");
  const second = await db.user.create({
    data: {
      organizationId,
      primaryBranchId,
      displayName: "Test salesperson",
      normalizedEmail: "sales@example.invalid",
      authSubject: randomUUID(),
      status: "active",
    },
  });
  const role = await db.role.findFirstOrThrow({ where: { name: "Salesperson", organizationId } });
  async function access(action, fields) {
    const target = await db.user.findUniqueOrThrow({ where: { id: second.id } });
    const form = new FormData();
    for (const [k, v] of Object.entries({ action, id: second.id, version: target.version, ...fields }))
      form.append(k, v);
    return serial(db, (tx) => adminWrite(tx, actor, form));
  }
  await access("users.grant", { roleId: role.id, scope: "org" });
  const seller = await activeMember(db, second.authSubject);
  assert.equal(await scheduled(seller, "payments", collection.id), 0);
  assert.equal(await scheduled(seller, "leads", task.id), 0);
  assert.equal(await db.workRecord.count({ where: { ...scope(seller, "quotes"), id: untaxed.id } }), 0);
  assert.equal(await db.workRecord.count({ where: { ...scope(seller, "orders"), id: delivery.id } }), 0);
  const otherOrder = await fetchRow(delivery.id);
  const noteForm = new FormData();
  for (const [name, value] of Object.entries({
    kind: "orders", action: "comment", id: otherOrder.id, version: otherOrder.version, body: "Denied",
  })) noteForm.set(name, String(value));
  await assert.rejects(
    serial(db, (tx) => collaborate({ tx, member: seller, request: randomUUID() }, noteForm)),
    { code: "P2025" },
  );
  assert.deepEqual(await stageSuggestions(db, seller, 0, section("quotations")), []);
  const prospect = await save("prospects", {
    salutation: "Mr.",
    title: "Mr. Test prospects",
    source: "referral",
    sourceDetails: "Team referral",
    priority: "normal",
  });
  assert.equal(prospect.title, "Mr. Test prospects");
  const assigned = await write({
    action: "assign",
    kind: "prospects",
    id: prospect.id,
    version: prospect.version,
    ownerId: seller.id,
    reason: "Follow up",
  });
  assert.equal(assigned.ownerId, seller.id);
  assert.equal((await stageSuggestions(db, seller, 0, section("prospecting")))[0].id, assigned.id);
  assert.equal(
    (await suggestions()).some((item) => item.id === assigned.id),
    false,
  );
  const contacted = await move(assigned, "contacted", {}, seller);
  const converted = await Promise.allSettled(
    [1, 2].map(() => move(contacted, "converted", { title: "Separate lead", amount: "100" }, seller)),
  );
  assert.equal(converted.filter((r) => r.status === "fulfilled").length, 1);
  const convertedProspect = await fetchRow(prospect.id);
  assert.equal((await fetchRow(convertedProspect.customerId)).title, "Mr. Test prospects");
  assert.equal(await db.workRecord.count({ where: { kind: "leads", sourceId: prospect.id } }), 1);
  assert.equal(await db.workRecord.count({ where: { ...scope(seller, "leads"), id: lead.id } }), 0);
  assert.equal(await db.workRecord.count({ where: { ...scope(seller, "packages"), id: bundle.id } }), 1);
  await assert.rejects(
    write(
      {
        kind: "quotes",
        action: "save",
        sourceId: lead.id,
        title: "Denied",
        due,
        terms: "Test",
        packageId: bundle.id,
      },
      seller,
    ),
  );
  await assert.rejects(
    save("policies", { type: "evaluation", weights: "10,20,30", start: today.toString(), due }),
    /100/,
  );
  const period = {
    start: today.subtract({ days: 30 }).toString(),
    due: today.toString(),
    metric: "orders",
    ownerId: seller.id,
  };
  await assert.rejects(save("targets", { ...period, amount: "0" }), /positive/);
  await assert.rejects(save("targets", { ...period, amount: "100", goal: "0" }), /positive/);
  await assert.rejects(save("targets", { ...period, amount: "100", goal: "100.001" }), /decimal/);
  const target = await move(
    await move(await save("targets", { ...period, amount: "2000" }), "published"),
    "locked",
  );
  assert.equal(target.fields.actual, "0");
  const draftReview = await save("evaluations", {
    sourceId: target.id,
    strengths: "Test strengths",
    goals: "Test goal",
  });
  assert.equal(await db.workRecord.count({ where: scope(seller, "evaluations") }), 0);
  const review = await move(await move(draftReview, "reviewed"), "published");
  await assert.rejects(move(review, "acknowledged"), /employee/);
  const acknowledged = await move(review, "acknowledged", {}, seller);
  const locked = await move(acknowledged, "locked");
  await assert.rejects(move(locked, "reviewed"), /Invalid transition/);
  await access("users.revokeRole", { assignmentId: seller.assignments[0].id });
  const restricted = await activeMember(db, second.authSubject);
  assert.equal(await db.workRecord.count({ where: scope(restricted, "packages") }), 0);
  assert.equal(
    await db.workRecord.count({
      where: { AND: [scope(actor, "invoices"), scope(restricted, "invoices", "export")] },
    }),
    0,
  );
  console.log(
    "Private sales records, evaluation visibility, acknowledgment, locking and role revocation passed",
  );
}
