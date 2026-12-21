import { BusinessPerformance } from "../business-performance";
import { Analytics, Dashboard } from "../reporting";
import Link from "next/link";
import { Suspense } from "react";
import { Brand } from "../../brand";
import { Avatar } from "../avatar";
import { notFound } from "next/navigation";
import { uuid } from "@/lib/admin";
import { requireMember } from "@/lib/access";
import { getDb } from "@/lib/db";
import { Bell, Plus } from "lucide-react";
import { Navigation } from "../navigation";
import { SignOut, WorkspaceSearch } from "../controls";
import { ThemeToggle, WorkspaceTheme } from "../theme";
import { Admin } from "../admin";
import { Records, RecordLink } from "../records";
import { can } from "@/lib/access";
import { modules, recordLabel, recordPath } from "@/lib/modules";
import { isSalesperson } from "@/lib/permissions";
import { visible } from "@/lib/records";
import { Heading, Card, type Params } from "../shared";

async function Workspace(props: PageProps<"/[...slug]">) {
  const { slug } = await props.params;
  const raw = await props.searchParams;
  const params: Params = {};
  for (const [key, value] of Object.entries(raw)) if (typeof value === "string") params[key] = value;
  const member = await requireMember();
  const { organizationId } = member;
  const db = getDb();
  const unread = await db.notification.count({
    where: { organizationId, recipientId: member.id, readAt: null },
  });
  const [base, section, item] = slug;
  const quick = ["prospects", "leads", "followups", "quotes"].filter(
    (k) => can(member, k + ".view") && can(member, k + ".create"),
  );
  let content;
  if (base === "403")
    content = (
      <Card title="Access denied">
        <p>Your role does not include access to this page.</p>
        <Link href="/dashboard">Back to dashboard</Link>
      </Card>
    );
  else if (base === "dashboard" && section === "business-performance") {
    content = <BusinessPerformance member={member} params={params} />;
  } else if (base === "dashboard") {
    content = <Dashboard member={member} params={params} />;
  } else if (
    ["approvals", "reports", "collections"].includes(base) ||
    (base === "performance" && (!section || section === "employees"))
  ) {
    content = <Analytics member={member} slug={slug} params={params} />;
  } else if (base === "search") {
    const q = params.q?.trim().slice(0, 100) || "";
    const results =
      q.length < 2
        ? []
        : await db.workRecord.findMany({
            where: {
              AND: [
                visible(member),
                {
                  OR: [
                    { title: { contains: q, mode: "insensitive" } },
                    { number: { contains: q, mode: "insensitive" } },
                  ],
                },
              ],
            },
            take: 50,
            orderBy: { updatedAt: "desc" },
          });
    content = (
      <>
        <Heading title="Search" />
        <Card
          title={q.length < 2 ? "Enter two or more characters" : results.length + " matching records"}
        >
          {results.map((r) => (
            <RecordLink row={r} key={r.id} />
          ))}
        </Card>
      </>
    );
  } else if (
    ["admin", "profile", "notifications"].includes(base) &&
    !(base === "admin" && ["templates", "policies"].includes(section))
  ) {
    if (item && item !== "new" && !uuid.safeParse(item).success) notFound();
    content = <Admin member={member} slug={slug} params={params} />;
  } else content = <Records member={member} slug={slug} params={params} />;
  return (
    <WorkspaceTheme>
      <Navigation member={member} path={"/" + slug.join("/")} />
      <div className="work">
        <header>
          <span className="crumb">
            {slug
              .filter((s) => s.length < 32)
              .map((s, i) => i === 0 && s === "orders" ? recordLabel(s, isSalesperson(member)) : s)
              .join(" / ")
              .replaceAll("-", " ")}
          </span>
          <WorkspaceSearch query={base === "search" ? params.q : ""} />
          <div className="row">
            {quick.length > 0 && (
              <details className="quick">
                <summary title="Quick create" aria-label="Quick create" className="icon">
                  <Plus size={18} />
                </summary>
                <div>
                  {quick.map((k) => (
                    <Link key={k} href={recordPath(k, "new")}>
                      New {modules[k].singular}
                    </Link>
                  ))}
                </div>
              </details>
            )}
            <ThemeToggle />
            <Link
              className="icon notifications"
              href="/notifications"
              aria-label={unread + " unread notifications"}
            >
              <Bell />
              {unread > 0 && <span>{unread > 99 ? "99+" : unread}</span>}
            </Link>
            <Link
              className="avatar"
              title={member.displayName}
              aria-label={`Profile for ${member.displayName}`}
              href="/profile"
            >
              <Avatar name={member.displayName} photo={member.profileImage} />
            </Link>
            <SignOut />
          </div>
        </header>
        <main className={base === "dashboard" && !section ? "stack dashboard" : "stack"}>
          {params.saved && (
            <div role="status" className="notice">
              Changes saved.
            </div>
          )}
          {content}
        </main>
      </div>
    </WorkspaceTheme>
  );
}
export default function Page(props: PageProps<"/[...slug]">) {
  return (
    <Suspense
      fallback={
        <main className="access workspace-loading" aria-busy="true">
          <Brand />
          <div className="loading-track" aria-hidden="true" />
          <p role="status">Opening workspace…</p>
        </main>
      }
    >
      <Workspace {...props} />
    </Suspense>
  );
}
