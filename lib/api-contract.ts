import { z } from "zod";
import { modules } from "./modules";

export const filters = z
  .object({
    q: z.string().trim().max(150).optional(),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    sort: z
      .enum(["createdAt", "updatedAt", "dueAt", "number", "title", "amount", "status"])
      .default("createdAt"),
    order: z.enum(["asc", "desc"]).default("desc"),
    status: z.string().max(50).optional(),
    branchId: z.uuid().optional(),
    ownerId: z.uuid().optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((f) => !f.from || !f.to || f.from <= f.to);
const item = z.strictObject({
  product: z.uuid(),
  quantity: z.string(),
  lineDiscount: z.string().default("0"),
  mode: z.enum(["percent", "amount"]).default("amount"),
  unitPrice: z.string().optional(),
});
const body = z.record(z.string(), z.unknown());
export type ListFilters = z.output<typeof filters>;
export type ApiItem = z.input<typeof item>;
export type ApiWrite = {
  expectedVersion?: number;
  title?: string;
  sourceId?: string;
  items?: ApiItem[];
  reason?: string;
  evidence?: string;
  [key: string]: unknown;
};
export type ApiResult<T> =
  | { data: T; meta: { requestId: string; page?: number; pageSize?: number; total?: number } }
  | { error: { requestId: string; code: string; message: string; fields: Record<string, string> } };

const transitions: Record<string, string> = {
  qualify: "contacted",
  convert: "converted",
  disqualify: "disqualified",
  "mark-lost": "lost",
  archive: "archived",
  start: "in_progress",
  complete: "completed",
  reschedule: "reschedule",
  cancel: "cancelled",
  void: "void",
  publish: "published",
  retire: "retired",
  submit: "pending_approval",
  approve: "approved",
  reject: "rejected",
  send: "sent",
  accept: "accepted",
  revise: "draft",
  handover: "handed_over",
  issue: "issued",
  post: "posted",
  reconcile: "reconciled",
  reverse: "reversed",
  hold: "on_hold",
  resume: "active",
  "submit-delivery": "awaiting_acceptance",
  close: "closed",
  activate: "active",
  suspend: "suspended",
  "generate-renewal": "generate",
  decline: "declined",
  "record-paid": "paid",
  lock: "locked",
  review: "reviewed",
  acknowledge: "acknowledged",
};
export function mutationForm(
  kind: string,
  id: string | undefined,
  action: string | undefined,
  value: unknown,
  headers: Headers,
) {
  const data = body.parse(value);
  const form = new FormData();
  form.set("kind", kind);
  form.set("request", z.uuid().parse(headers.get("Idempotency-Key")));
  form.set("action", action === "assign" ? "assign" : action ? "transition" : "save");
  if (id) {
    form.set("id", z.uuid().parse(id));
    const header = headers.get("If-Match")?.replace(/^"(\d+)"$/, "$1");
    const version = z.coerce
      .number()
      .int()
      .positive()
      .parse(data.expectedVersion ?? header);
    if (header && Number(header) !== version) return null;
    form.set("version", String(version));
  }
  if (action && action !== "assign") {
    let next = Object.hasOwn(transitions, action) ? transitions[action] : action;
    if (action === "move-stage" && kind === "leads")
      next = z.enum(["discovery", "proposal", "negotiation"]).parse(data.stage);
    if (action === "reopen") next = modules[kind].initial;
    if (action === "start" && kind === "projects") next = "active";
    if (action === "activate" && kind === "renewals") next = "renewed";
    if (
      !Object.values(modules[kind].states).flat().includes(next) &&
      !(kind === "orders" && ["advance_received", "balance_received"].includes(next)) &&
      !(kind === "followups" && next === "reschedule")
    )
      return null;
    form.set("next", next);
  }
  const allowed = new Set([
    ...modules[kind].fields.map((f) => f.name),
    "title",
    "reason",
    "evidence",
    "nextDue",
    "nextSubject",
    "outcome",
    "customerId",
    "amount",
    "due",
  ]);
  if (!id) allowed.add("sourceId");
  if (kind === "orders" && ["advance_received", "balance_received"].includes(action ?? "")) {
    allowed.add("method");
    allowed.add("code");
  }
  if (kind === "targets" || action === "assign") allowed.add("ownerId");
  if (kind === "quotes") allowed.add("packageId");
  for (const [key, v] of Object.entries(data)) {
    if ((key === "expectedVersion" && id) || (key === "stage" && action === "move-stage")) continue;
    if (key === "items" && ["quotes", "packages", "price-lists"].includes(kind) && !action) {
      for (const entry of z.array(item).min(1).max(100).parse(v)) {
        if (kind === "packages" && entry.unitPrice !== undefined) return null;
        if (kind === "quotes" && entry.unitPrice === undefined) form.append("unitPrice", "");
        for (const [k, s] of Object.entries(entry)) form.append(k, s);
      }
    } else if (key === "commissions" && kind === "payouts") {
      for (const commission of z.array(z.uuid()).min(1).max(100).parse(v))
        form.append("commission", commission);
    } else if (
      allowed.has(key) ||
      (kind === "invoices" && /^bill-[1-9]\d{0,2}$/.test(key)) ||
      (((kind === "quotes" && action === "accept") ||
        (kind === "orders" && action === "advance_received")) &&
        /^team-[1-9]\d{0,2}$/.test(key))
    ) {
      form.set(key, z.string().max(3000).parse(v));
    } else return null;
  }
  return form;
}
