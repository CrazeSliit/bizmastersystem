export type Input = {
  name: string;
  label: string;
  type?: string;
  options?: string[];
  required?: boolean;
};
export type Module = {
  label: string;
  singular: string;
  prefix: string;
  path: string;
  initial: string;
  fields: Input[];
  sources?: string[];
  manual?: boolean;
  money?: boolean;
  states: Record<string, string[]>;
};
export function field(
  name: string,
  label: string,
  type: string | string[] = "text",
  required = false,
): Input {
  return Array.isArray(type)
    ? { name, label, options: type, required }
    : { name, label, type, required };
}
const source = field("source", "Source", ["observation", "referral", "contact", "other"], true);
const priority = field("priority", "Priority", ["normal", "high", "low"], true);
const phone = field("phone", "Phone", "tel");
const email = field("email", "Email", "email");
const notes = field("notes", "Notes", "textarea");
export const prospectTitles = [
  "Mr.", "Mrs.", "Miss", "Ms.", "Dr.", "Prof.", "Rev." , "Ven.", "Hon.",
];

export function prospectName(title: string, salutation?: string) {
  if (!salutation) return title;
  const first = title.split(" ", 1)[0];
  const normalize = (word: string) => word.toLowerCase().replace(/\.$/, "");
  return normalize(first) === normalize(salutation) ? title.slice(first.length).trimStart() : title;
}

const contactFields = [
  field("contact", "Contact name"),
  phone,
  email,
  field("industry", "Industry"),
  field("website", "Website", "url"),
  field("street", "Address"),
  field("city", "City"),
  field("country", "Country"),
];
const methods = ["call", "visit", "email", "message", "meeting", "observation", "other"];
export const modules: Record<string, Module> = {
  policies: {
    path: "admin/policies",
    label: "Policies",
    singular: "policy version",
    prefix: "POL",
    initial: "draft",
    fields: [
      field("type", "Policy", ["commission", "renewal", "evaluation"], true),
      field("start", "Effective from", "date", true),
      field("due", "End (exclusive)", "date", true),
      field("rate", "Commission rate (%)", "number"),
      field("leadDays", "Renewal lead time in days", "number"),
      field("weights", "Evaluation weights (sales, activity, collections)", "text"),
      notes,
    ],
    states: { draft: ["published"], published: ["retired"] },
  },
  templates: {
    path: "admin/templates",
    label: "Templates",
    singular: "template",
    prefix: "TPL",
    initial: "draft",
    fields: [
      field("type", "Template type", ["project checklist", "quote terms", "invoice terms"], true),
      field("language", "Language", "text", true),
      field("body", "Text or checklist (one task per line)", "textarea", true),
    ],
    states: { draft: ["published"], published: ["retired"] },
  },
  prospects: {
    path: "sales/prospects",
    prefix: "PRO",
    label: "Prospects",
    singular: "prospect",
    initial: "new",
    money: true,
    fields: [
      field("salutation", "Title", prospectTitles),
      field("businessName", "Company name"),
      source,
      field("sourceDetails", "Source details", "textarea"),
      ...contactFields,
      priority,
      field("interest", "Interested in"),
      field("amount", "Budget (LKR)", "number"),
      field("due", "Expected need date", "date"),
      notes,
    ],
    states: {
      new: ["contacted", "disqualified"],
      contacted: ["converted", "disqualified"],
      disqualified: ["new"],
    },
  },
  customers: {
    path: "customers",
    prefix: "CUS",
    label: "Customers",
    singular: "customer",
    initial: "active",
    fields: [
      field("type", "Customer type", ["business", "individual"], true),
      field("businessName", "Business name"),
      field("legalName", "Legal name"),
      field("registration", "Registration number"),
      field("taxId", "Tax identifier"),
      ...contactFields,
      field("source", "Source", [...source.options!, "direct"], true),
      field("tags", "Tags"),
      field("consent", "Permission to contact", ["unknown", "yes", "no"], true),
      notes,
    ],
    states: { active: ["archived"], archived: ["active"] },
  },
  leads: {
    path: "sales/leads",
    prefix: "LEA",
    label: "Leads",
    singular: "lead",
    initial: "qualified",
    money: true,
    sources: ["customers"],
    fields: [
      source,
      field("amount", "Estimated value (LKR)", "number", true),
      field("probability", "Probability (%)", "number", true),
      field("due", "Expected close", "date"),
      priority,
      field("requirements", "Requirements", "textarea"),
      notes,
    ],
    states: {
      qualified: ["discovery", "lost"],
      discovery: ["proposal", "lost"],
      proposal: ["negotiation", "lost"],
      negotiation: ["lost"],
      lost: ["qualified"],
    },
  },
  activities: {
    path: "sales/activities",
    prefix: "ACT",
    label: "Activities",
    singular: "activity",
    manual: false,
    initial: "completed",
    sources: ["prospects", "customers", "leads", "quotes", "invoices", "projects", "renewals"],
    fields: [
      field("type", "Activity type", methods, true),
      field("occurred", "Date and time", "datetime-local", true),
      field(
        "outcome",
        "Outcome",
        ["contacted", "no answer", "interested", "not interested", "next step", "other"],
        true,
      ),
      field("duration", "Duration in minutes", "number"),
      notes,
    ],
    states: { completed: ["void"] },
  },
  followups: {
    path: "followups",
    prefix: "FOL",
    label: "Follow-ups",
    singular: "follow-up",
    initial: "open",
    sources: ["prospects", "customers", "leads", "quotes", "orders", "invoices", "projects", "renewals"],
    fields: [
      field("type", "Follow-up type", [...methods, "payment reminder", "renewal reminder"], true),
      field("due", "Due date and time", "datetime-local", true),
      priority,
      notes,
    ],
    states: {
      open: ["in_progress", "completed", "cancelled"],
      in_progress: ["completed", "cancelled"],
      cancelled: ["open"],
      completed: ["open"],
    },
  },
  products: {
    path: "catalog/products",
    label: "Products",
    singular: "product",
    prefix: "PRD",
    initial: "draft",
    money: true,
    fields: [
      field("type", "Type", ["product", "service", "recurring"], true),
      field("category", "Category", "text", true),
      field("operationsTeam", "Operations team", ["Tech Hub", "Creative Forge"]),
      field("amount", "Price (LKR)", "number", true),
      field("taxRate", "Approved tax rate (%)", "number"),
      field("project", "Project required", ["no", "yes"]),
      field("months", "Recurring interval in months", "number"),
      notes,
    ],
    states: { draft: ["published"], published: ["retired"] },
  },
  packages: {
    path: "catalog/packages",
    label: "Packages",
    singular: "package",
    prefix: "PKG",
    initial: "draft",
    money: true,
    fields: [field("code", "Package code", "text", true), field("terms", "Terms", "textarea")],
    states: {
      draft: ["pending_approval"],
      pending_approval: ["approved", "rejected"],
      approved: ["published"],
      published: ["retired"],
    },
  },
  "price-lists": {
    path: "catalog/price-lists",
    label: "Price lists",
    singular: "price list",
    prefix: "PL",
    initial: "draft",
    fields: [
      field("start", "Effective from", "date", true),
      field("due", "Effective until", "date", true),
      field("priority", "Priority", "number", true),
    ],
    states: { draft: ["published"], published: ["retired"] },
  },
  quotes: {
    path: "quotes",
    label: "Quotes",
    singular: "quote",
    prefix: "QT",
    initial: "draft",
    money: true,
    sources: ["leads", "renewals"],
    fields: [
      field("due", "Valid until", "date", true),
      field("discount", "Order discount (LKR)", "number"),
      field("advance", "Required advance (%)", "number"),
      field("terms", "Terms and scope", "textarea", true),
      notes,
    ],
    states: {
      draft: ["accepted", "sent", "cancelled"],
      pending_approval: ["accepted", "sent", "draft", "cancelled"],
      approved: ["accepted", "sent", "cancelled"],
      sent: ["accepted", "rejected", "cancelled"],
      rejected: ["draft"],
    },
  },
  orders: {
    path: "orders",
    label: "Orders",
    singular: "order",
    prefix: "SO",
    initial: "confirmed",
    money: true,
    manual: false,
    fields: [],
    states: { confirmed: ["handed_over", "cancelled"], handed_over: ["completed"] },
  },
  invoices: {
    path: "invoices",
    label: "Invoices",
    singular: "invoice",
    prefix: "DRAFT",
    initial: "draft",
    money: true,
    sources: ["orders", "renewals"],
    fields: [
      field("due", "Due date", "date", true),
      field("terms", "Payment terms", "textarea", true),
      field("reference", "Customer reference"),
    ],
    states: { draft: ["issued"], issued: ["void"] },
  },
  payments: {
    path: "payments",
    label: "Payments",
    singular: "payment",
    prefix: "PAY",
    initial: "recorded",
    money: true,
    sources: ["invoices"],
    fields: [
      field("amount", "Payment amount (LKR)", "number", true),
      field("method", "Payment method", ["bank transfer", "cash", "card", "cheque", "other"], true),
      field("code", "Receipt or transaction reference", "text", true),
      field("received", "Received at", "datetime-local", true),
      notes,
    ],
    states: { recorded: ["posted"], posted: ["reconciled", "reversed"], reconciled: ["reversed"] },
  },
  "credit-notes": {
    path: "credit-notes",
    label: "Credit notes",
    singular: "credit note",
    prefix: "CN",
    initial: "draft",
    money: true,
    sources: ["invoices"],
    fields: [
      field("amount", "Credit (LKR)", "number", true),
      field("justification", "Reason", "textarea", true),
    ],
    states: {
      draft: ["pending_approval"],
      pending_approval: ["approved", "rejected"],
      approved: ["issued"],
    },
  },
  projects: {
    path: "projects",
    label: "Projects",
    singular: "project",
    prefix: "PJ",
    initial: "pending",
    sources: ["orders"],
    fields: [
      field("start", "Planned start", "date", true),
      field("due", "Due date", "date", true),
      priority,
      field("criteria", "Acceptance criteria", "textarea", true),
      field("tasks", "Required tasks, one per line", "textarea", true),
      notes,
    ],
    states: {
      pending: ["active", "cancelled"],
      active: ["on_hold", "awaiting_acceptance", "closed", "cancelled"],
      on_hold: ["active", "cancelled"],
      awaiting_acceptance: ["active", "closed"],
    },
  },
  contracts: {
    path: "contracts",
    label: "Contracts",
    singular: "contract",
    prefix: "CT",
    initial: "pending",
    sources: ["orders"],
    money: true,
    fields: [
      field("start", "Service start", "date", true),
      field("terms", "Service terms", "textarea", true),
    ],
    states: {
      pending: ["active", "cancelled"],
      active: ["suspended", "generate", "cancelled"],
      suspended: ["active", "cancelled"],
    },
  },
  renewals: {
    path: "renewals",
    label: "Renewals",
    singular: "renewal",
    prefix: "RN",
    initial: "upcoming",
    manual: false,
    money: true,
    fields: [
      field("cycle", "Renewal cycle"),
      field("start", "Period start"),
      field("end", "End (exclusive)"),
    ],
    states: {
      upcoming: ["due", "declined"],
      due: ["declined"],
      quoted: ["declined"],
      accepted: ["awaiting_activation"],
      awaiting_activation: ["renewed"],
    },
  },
  commissions: {
    path: "commissions",
    label: "Commissions",
    singular: "commission",
    prefix: "CM",
    initial: "eligible",
    money: true,
    sources: ["payments"],
    fields: [],
    states: { eligible: ["pending_approval"], pending_approval: ["approved", "rejected"] },
  },
  payouts: {
    path: "commissions/payouts",
    label: "Payout batches",
    singular: "payout batch",
    prefix: "PB",
    initial: "draft",
    money: true,
    fields: [field("start", "Period start", "date", true), field("due", "Period end", "date", true)],
    states: {
      draft: ["pending_approval", "cancelled"],
      pending_approval: ["approved", "rejected", "cancelled"],
      approved: ["paid", "cancelled"],
    },
  },
  targets: {
    path: "performance/targets",
    label: "Targets",
    singular: "target",
    prefix: "TG",
    initial: "draft",
    money: true,
    fields: [
      field("metric", "Metric", ["orders", "payments", "invoices"], true),
      field("start", "Start", "date", true),
      field("due", "End (exclusive)", "date", true),
      field("amount", "Target (LKR)", "number", true),
      field("goal", "Goal (LKR)", "number"),
    ],
    states: { draft: ["published", "cancelled"], published: ["locked"] },
  },
  evaluations: {
    path: "performance/evaluations",
    label: "Evaluations",
    singular: "evaluation",
    prefix: "EV",
    initial: "draft",
    sources: ["targets"],
    fields: [
      field("strengths", "Strengths", "textarea", true),
      field("goals", "Development goals", "textarea", true),
      field("comments", "Review comments", "textarea"),
    ],
    states: {
      draft: ["reviewed"],
      reviewed: ["published"],
      published: ["acknowledged"],
      acknowledged: ["locked"],
    },
  },
};
export const recordLabel = (kind: string, personal: boolean) =>
  personal && kind === "orders" ? "Invoices" : modules[kind].label;
export const recordPath = (kind: string, id?: string) => "/" + modules[kind].path + (id ? "/" + id : "");
export function displayStage(kind: string, status: string) {
  return kind === "quotes" && status === "pending_approval" ? "customer_decision" : status;
}
export const editable = (kind: string, status: string) =>
  (
    ({
      prospects: ["new", "contacted"],
      leads: ["qualified", "discovery", "proposal", "negotiation"],
      quotes: ["draft", "sent", "pending_approval", "approved", "rejected"],
      customers: ["active"],
      activities: ["completed"],
      followups: ["open", "in_progress"],
    }) as Record<string, string[]>
  )[kind]?.includes(status) ?? ["draft", "recorded"].includes(status);
export const requiredReason = [
  "lost",
  "disqualified",
  "cancelled",
  "void",
  "rejected",
  "reversed",
  "declined",
  "on_hold",
  "open",
  "new",
  "qualified",
  "reschedule",
  "archived",
];
