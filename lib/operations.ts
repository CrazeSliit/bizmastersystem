export const divisions = ["Tech Hub", "Creative Forge"] as const;
export type Division = (typeof divisions)[number];

export function divisionFor(category: string, selected?: string): Division | undefined {
  const name = category.trim().toLowerCase();
  if (/^(biz\s*)?tech hub$|^bizny\b|^it$/.test(name)) return "Tech Hub";
  if (/^(biz\s*)?creative forge$/.test(name)) return "Creative Forge";
  return divisions.find((division) => division === selected);
}

export function operationsTeams(organizationId: string, branchId: string, branchCode: string) {
  return divisions.map((name) => ({
    name,
    organizationId,
    branchId,
    code:
      (branchCode === "MAIN" ? "" : branchId + "-") +
      (name === "Tech Hub" ? "TECH-HUB" : "CREATIVE-FORGE"),
  }));
}
