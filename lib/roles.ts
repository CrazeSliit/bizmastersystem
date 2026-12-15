export const administration = ["users", "roles", "settings", "audit", "jobs"];
export const operations = [
  "customers",
  "prospects",
  "leads",
  "activities",
  "followups",
  "products",
  "packages",
  "price-lists",
  "quotes",
  "orders",
  "invoices",
  "payments",
  "credit-notes",
  "projects",
  "contracts",
  "renewals",
  "commissions",
  "payouts",
  "targets",
  "evaluations",
  "approvals",
  "reports",
];
export const roleDomains: Record<string, string[]> = {
  "System administrator": [...administration, ...operations.filter((domain) => domain !== "approvals")],
  Executive: operations,
  "Sales manager": [
    "customers",
    "prospects",
    "leads",
    "activities",
    "followups",
    "products",
    "packages",
    "price-lists",
    "quotes",
    "orders",
    "targets",
    "evaluations",
    "approvals",
    "reports",
  ],
  Salesperson: [
    "customers",
    "prospects",
    "leads",
    "activities",
    "followups",
    "products",
    "packages",
    "price-lists",
    "quotes",
    "orders",
    "renewals",
    "evaluations",
  ],
  "Back office": ["customers", "orders", "projects", "contracts", "renewals", "followups"],
  Finance: [
    "customers",
    "orders",
    "renewals",
    "invoices",
    "payments",
    "credit-notes",
    "commissions",
    "payouts",
    "reports",
  ],
  "Project officer": ["projects", "followups"],
  Auditor: [...operations, "audit"],
};
export const actions = ["view", "create", "update", "approve", "export"];
export function initialActions(role: string, domain: string) {
  if (role === "System administrator" && ["products", "packages", "price-lists"].includes(domain))
    return ["view", "create", "update"];
  if (role === "System administrator" && operations.includes(domain)) return ["view"];
  if (role === "Auditor" || domain === "audit" || domain === "reports") return ["view", "export"];
  if (role === "Salesperson" && ["products", "packages", "price-lists"].includes(domain))
    return ["view"];
  if (role === "Salesperson" && domain === "orders") return ["view", "create"];
  if (role === "Salesperson" && domain === "evaluations") return ["view", "update"];
  if (domain === "renewals" && ["Salesperson", "Finance"].includes(role)) return ["view"];
  return actions.filter(
    (a) =>
      !(domain === "products" && a === "create") &&
      (a !== "approve" || ["Executive", "Sales manager", "Finance"].includes(role)),
  );
}
