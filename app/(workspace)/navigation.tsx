import Link from "next/link";
import {
  Activity,
  BadgePercent,
  Bell,
  Boxes,
  BriefcaseBusiness,
  Building,
  CalendarDays,
  ChartColumn,
  ChartNoAxesCombined,
  ClipboardCheck,
  ContactRound,
  FileBadge,
  FileCheck2,
  FileClock,
  FileText,
  FolderKanban,
  HandCoins,
  Handshake,
  House,
  Layers,
  LibraryBig,
  ListChecks,
  Network,
  Package,
  PanelTop,
  Receipt,
  RefreshCw,
  ScrollText,
  Settings,
  Shield,
  SquareKanban,
  Tags,
  Target,
  Users,
  Wallet,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { can, orgAccess, type Member } from "@/lib/access";
import { isOrgAdmin, isSalesperson, showModuleLink } from "@/lib/permissions";
import { modules, recordLabel, recordPath } from "@/lib/modules";
import { Brand } from "../brand";
import { Sidebar } from "./controls";

type Item = [string, LucideIcon, string?, string?];
const groups: [string, Item[]][] = [
  [
    "Sales",
    [
      ["prospects", ContactRound],
      ["leads", Handshake],
      ["quotes", BriefcaseBusiness, "Direct Business", "/sales/direct-business"],
      ["leads", SquareKanban, "Sales Stages", "/sales/pipeline"],
      ["activities", Activity],
      ["quotes", FileText],
      ["orders", FileCheck2],
    ],
  ],
  [
    "Follow-ups",
    [
      ["followups", ListChecks],
      ["followups", CalendarDays, "Calendar", "/followups/calendar"],
    ],
  ],
  [
    "Customers and catalog",
    [
      ["customers", Building],
      ["products", Package],
      ["packages", Boxes],
      ["price-lists", Tags],
    ],
  ],
  [
    "Finance",
    [
      ["invoices", Receipt],
      ["payments", Wallet],
      ["invoices", FileClock, "Collections", "/collections"],
      ["credit-notes", FileBadge],
    ],
  ],
  [
    "Back office",
    [
      ["projects", FolderKanban],
      ["contracts", BriefcaseBusiness],
      ["renewals", RefreshCw],
    ],
  ],
  [
    "Performance",
    [
      ["commissions", BadgePercent],
      ["payouts", HandCoins],
      ["targets", ChartNoAxesCombined, "Performance", "/performance"],
      ["targets", Target],
      ["evaluations", ClipboardCheck],
      ["reports", ChartColumn, "Reports", "/reports"],
    ],
  ],
  [
    "Administration",
    [
      ["users", Users, "Staff", "/admin/users"],
      ["roles", Shield, "Roles", "/admin/roles"],
      ["settings", Building, "Branches", "/admin/branches"],
      ["settings", Network, "Teams", "/admin/teams"],
      ["settings", Settings, "Settings", "/admin/settings"],
      ["policies", Layers],
      ["templates", LibraryBig],
      ["audit", ScrollText, "Audit history", "/admin/audit"],
      ["jobs", Workflow, "Background jobs", "/admin/jobs"],
      ["settings", PanelTop, "System health", "/admin/system"],
    ],
  ],
];
export function Navigation({ member, path }: { member: Member; path: string }) {
  const personal = isSalesperson(member);
  const hideSalesTools = personal || isOrgAdmin(member);
  const selected = (href: string) => path === href || path.startsWith(href + "/");
  function link([key, Icon, title, href]: Item) {
    const url = href ?? recordPath(key);
    const label = title ?? recordLabel(key, personal);
    const active =
      selected(url) &&
      !groups.some(([, items]) =>
        items.some(([k, , , p]) => {
          const other = p ?? recordPath(k);
          return other.length > url.length && selected(other);
        }),
      );
    return (
      <Link
        key={url}
        title={label}
        aria-current={active ? "page" : undefined}
        className={active ? "selected" : ""}
        href={url}
      >
        <Icon />
        <span>{label}</span>
      </Link>
    );
  }
  return (
    <Sidebar>
      <Brand compact />
      <nav aria-label="Workspace">
        {link(["dashboard", House, "Dashboard", "/dashboard"])}
        {Object.keys(modules).some((k) => can(member, k + ".approve")) &&
          link(["approvals", ClipboardCheck, "Approvals", "/approvals"])}
        {link(["notifications", Bell, "Notifications", "/notifications"])}
        {groups.map(([title, items]) => {
          const allowed = items.filter(([key, , , href]) => {
            if (!showModuleLink(member, key)) return false;
            if (hideSalesTools && (key === "activities" || href === "/sales/pipeline")) return false;
            if (href === "/collections" && !can(member, "reports.view")) return false;
            if (href === "/reports" && orgAccess(member, "audit.view")) return true;
            return (title === "Administration" ? orgAccess : can)(member, key + ".view");
          });
          if (!allowed.length) return null;
          return (
            <div key={title}>
              <h3>{title}</h3>
              {allowed.map(link)}
            </div>
          );
        })}
      </nav>
    </Sidebar>
  );
}
