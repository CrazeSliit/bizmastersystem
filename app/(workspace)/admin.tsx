import Link from "next/link";
import { currentGrant } from "@/lib/member";
import { notFound, redirect } from "next/navigation";
import { canGrantCustomPermission, orgAccess, type Member } from "@/lib/access";
import { getDb } from "@/lib/db";
import { currentMember } from "@/lib/access";
import { Form, PasswordChange } from "./controls";
import { StaffRole, TemporaryPassword } from "./staff-access";
import { canAssignRole, isOrgAdmin } from "@/lib/permissions";
import {
  Card,
  Field,
  Table,
  Heading,
  Filter,
  Badge,
  Pager,
  skip,
  pageSize,
  date,
  type Params,
} from "./shared";

export async function Admin({
  member,
  slug,
  params,
}: {
  member: Member;
  slug: string[];
  params: Params;
}) {
  const [base, section, item] = slug;
  const db = getDb();
  const { organizationId, organization } = member;
  const where = { organizationId };
  const list = { take: pageSize(params), skip: skip(params) };
  const q = { contains: params.q?.slice(0, 100) || "", mode: "insensitive" as const };
  if (base === "profile" && !section)
    return (
      <>
        <Heading title="My profile">
          <Link className="secondary" href="/profile/security">
            Security
          </Link>
        </Heading>
        <Card title={member.normalizedEmail}>
          <p>
            {member.assignments.map((a) => a.role.name).join(", ") || "No assigned roles"} ·{" "}
            {organization.timezone}
          </p>
          <Form action="profile.save" version={member.version}>
            <div className="grid2">
              <Field name="name" label="Display name" required value={member.displayName} />
              <Field label="Phone" name="phone" value={member.phone ?? ""} />
              <Field
                label="Locale"
                name="locale"
                value={member.locale}
                required
                options={["en-LK", "en-GB", "en-US"].map((v) => [v, v])}
              />
              <Field
                key={member.preferences?.theme || "system"}
                label="Theme"
                name="theme"
                required
                value={member.preferences?.theme || "system"}
                options={[
                  ["system", "System"],
                  ["light", "Light"],
                  ["dark", "Dark"],
                ]}
              />
              <Field
                label="Date format"
                name="dateFormat"
                required
                value={member.preferences?.dateFormat || "DD/MM/YYYY"}
              />
            </div>
            <label className="check">
              <input
                type="checkbox"
                name="emailUpdates"
                defaultChecked={Boolean(
                  (member.preferences?.notificationPreferences as { email?: boolean })?.email,
                )}
              />
              Email updates
            </label>
          </Form>
        </Card>
      </>
    );
  if (base === "profile" && section === "security") {
    const current = await currentMember();
    const sessions = await db.session.findMany({
      where: { userId: member.authSubject!, expiresAt: { gt: new Date() } },
      select: { id: true, userAgent: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
    });
    return (
      <>
        <Heading title="Account security" />
        <div className="grid2">
          <Card title="Password">
            <PasswordChange />
          </Card>
          <Card title="Two-step verification">
            {current?.session.user.twoFactorEnabled ? (
              <Badge status="enabled" />
            ) : (
              <Link href="/mfa">Set up authenticator</Link>
            )}
          </Card>
        </div>
        <Card title="Active sessions">
          {sessions.map((s) => (
            <div className="between" key={s.id}>
              <span>
                {s.userAgent?.slice(0, 80)} · {date(s.updatedAt)}
              </span>
              {s.id === current?.session.session.id ? (
                "Current session"
              ) : (
                <Form action="profile.revoke" label="Revoke">
                  <input name="session" type="hidden" value={s.id} />
                </Form>
              )}
            </div>
          ))}
        </Card>
      </>
    );
  }
  if (base === "notifications") {
    const filter = { ...where, recipientId: member.id, readAt: params.unread ? null : undefined };
    const rows = await db.notification.findMany({
      where: filter,
      ...list,
      orderBy: { createdAt: "desc" },
    });
    return (
      <>
        <Heading title="Notifications">
          <Link href={params.unread ? "/notifications" : "?unread=1"}>
            {params.unread ? "View all" : "Unread"}
          </Link>
          <Form label="Mark all read" action="notifications.read" />
        </Heading>
        <Card>
          {rows.length === 0 && <p>You’re up to date.</p>}
          {rows.map((n) => (
            <div className="between" key={n.id}>
              <div>
                <strong>{n.title}</strong>
                <p>
                  {n.body} · {date(n.createdAt)}
                </p>
                {n.href && <Link href={n.href}>View record</Link>}
              </div>
              <Form
                id={n.id}
                version={1}
                action="notifications.read"
                label={n.readAt ? "Mark unread" : "Mark read"}
              >
                {n.readAt && <input type="hidden" name="unread" value="1" />}
              </Form>
            </div>
          ))}
          <Pager total={await db.notification.count({ where: filter })} params={params} />
        </Card>
      </>
    );
  }
  if (base !== "admin" || !section) notFound();
  const permission = ["teams", "branches", "system"].includes(section) ? "settings" : section;
  if (!orgAccess(member, permission + ".view")) redirect("/403");
  if (section === "audit") {
    const filter = { ...where, action: q };
    const rows = await db.auditEvent.findMany({
      ...list,
      where: filter,
      orderBy: { occurredAt: "desc" },
      include: { actor: true },
    });
    return (
      <>
        <Heading title="Audit history" />
        <Card>
          <Filter params={params} />
          <Table
            columns={["Time", "Actor", "Action", "Outcome", "Request"]}
            rows={rows.map((r) => [
              date(r.occurredAt),
              r.actor?.displayName ?? "System",
              r.action,
              <Badge key={r.id} status={r.outcome} />,
              r.requestId,
            ])}
          />
          <Pager params={params} total={await db.auditEvent.count({ where: filter })} />
        </Card>
      </>
    );
  }
  if (section === "jobs") {
    const scheduled = await db.job.findMany({ ...list, where, orderBy: { scheduledAt: "desc" } });
    const rows = await db.mailJob.findMany({
      ...list,
      where,
      orderBy: { createdAt: "desc" },
      select: { id: true, state: true, kind: true, createdAt: true, attempts: true },
    });
    return (
      <>
        <Heading title="Background jobs" />
        <Card title="Scheduled work">
          <Table
            columns={["Scheduled", "Type", "Status", "Attempts", "Action"]}
            rows={scheduled.map((r) => [
              date(r.scheduledAt),
              r.type,
              r.status,
              r.attempts,
              orgAccess(member, "jobs.update") && ["failed", "queued"].includes(r.status) ? (
                <Form
                  key={r.id}
                  id={r.id}
                  version={1}
                  label={r.status === "failed" ? "Retry" : "Cancel"}
                  action={r.status === "failed" ? "jobs.retry" : "jobs.cancel"}
                  confirm="Change this job's state?"
                />
              ) : (
                "—"
              ),
            ])}
          />
          <Pager params={params} total={await db.job.count({ where })} />
        </Card>
        <Card title="Mail queue">
          <Table
            columns={["Created", "Type", "State", "Attempts"]}
            rows={rows.map((r) => [date(r.createdAt), r.kind, r.state, r.attempts])}
          />
          <Pager params={params} total={await db.mailJob.count({ where })} />
        </Card>
      </>
    );
  }
  if (section === "system")
    return (
      <>
        <Heading title="System health" />
        <Card title="Database">
          <Badge status="connected" />
          <p>
            Pending mail · {await db.mailJob.count({ where: { organizationId, state: "pending" } })}
          </p>
          <p>Backup and storage monitoring · Unknown</p>
          <Link href="/admin/system">Refresh</Link>
        </Card>
      </>
    );
  if (section === "settings")
    return (
      <>
        <Heading title="Organization settings" />
        <Card>
          <Form action="settings.save" version={organization.version}>
            <Field name="name" required label="Display name" value={organization.name} />
            <Field name="legalName" required label="Legal name" value={organization.legalName} />
            <Field name="timezone" required label="Time zone" value={organization.timezone} />
            <p>Base currency · {organization.baseCurrency}</p>
          </Form>
        </Card>
      </>
    );
  const [branches, teams, roles] = await Promise.all([
    db.branch.findMany({ where }),
    db.team.findMany({ where }),
    db.role.findMany({ where, include: { permissions: true } }),
  ]);
  const options = (items: { id: string; name: string }[]): [string, string][] =>
    items.map((v) => [v.id, v.name]);
  if (section === "users") {
    const roleLabel = (a: {
      role: { name: string; isSystem: boolean };
      team: { name: string } | null;
    }) => {
      if (a.role.isSystem && a.role.name === "System administrator") return "Admin";
      if (a.role.isSystem && a.role.name === "Project officer" && a.team) return a.team.name;
      return a.role.name;
    };
    const assignable = roles
      .filter((role) => canAssignRole(member, role))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (item === "new") {
      if (!orgAccess(member, "users.create")) redirect("/403");
      const provision = isOrgAdmin(member) && orgAccess(member, "roles.update");
      const temporary = provision && params.mode !== "invite";
      return (
        <>
          <Heading title={temporary ? "Add staff" : "Invite a colleague"}>
            {provision && (
              <Link
                className="secondary"
                href={temporary ? "/admin/users/new?mode=invite" : "/admin/users/new"}
              >
                {temporary ? "Use email invitation" : "Use temporary password"}
              </Link>
            )}
          </Heading>
          <Card>
            <Form
              key={String(temporary)}
              action={temporary ? "users.create" : "users.invite"}
              label={temporary ? "Create account" : "Create invitation"}
              back="/admin/users"
            >
              <div className="grid2">
                <Field name="name" label="Full name" required />
                <Field name="email" type="email" label="Work email" required />
                <Field name="code" label="Staff code" />
                <StaffRole
                  primaryBranchId={member.primaryBranchId}
                  branches={branches
                    .filter((b) => b.status === "active" && !b.archivedAt)
                    .map(({ id, name }) => ({ id, name }))}
                  teams={teams
                    .filter((t) => t.status === "active" && !t.archivedAt)
                    .map(({ id, name, branchId }) => ({ id, name, branchId }))}
                  roles={
                    provision
                      ? roles
                          .filter((r) => r.isSystem && r.status === "active" && !r.archivedAt)
                          .map((r) => r.name)
                      : []
                  }
                />
              </div>
              {provision && (
                <p>
                  Tech Hub and Creative Forge give project access only within the selected team.
                  Admin grants system administrator access.
                </p>
              )}
              {temporary ? <TemporaryPassword /> : <p>Invitations expire in 24 hours.</p>}
            </Form>
          </Card>
        </>
      );
    }
    if (item) {
      const user = await db.user.findFirst({
        where: { ...where, id: item },
        include: {
          primaryBranch: true,
          assignments: {
            where: currentGrant(),
            include: { role: true, team: { select: { name: true } } },
          },
          memberships: { where: { effectiveTo: null }, include: { team: true } },
        },
      });
      if (!user) notFound();
      const props = { id: user.id, version: user.version };
      return (
        <>
          <Heading title={user.displayName}>
            <Badge status={user.status} />
          </Heading>
          <Card title={user.normalizedEmail}>
            {user.mustChangePassword && (
              <p className="notice">Waiting for the first password change.</p>
            )}
            <p>
              {user.primaryBranch?.name} · {user.employeeCode || "No staff code"}
            </p>
            {user.id !== member.id && (
              <div className="row">
                {user.status === "invited" ? (
                  <Form {...props} action="users.resend" label="Reissue invitation" />
                ) : (
                  <>
                    <Form
                      {...props}
                      action="users.revoke"
                      label="Revoke sessions"
                      confirm="Sign out this user on all devices?"
                    />
                    <Form
                      {...props}
                      action={user.status === "active" ? "users.disable" : "users.enable"}
                      label={user.status === "active" ? "Disable access" : "Reactivate"}
                      confirm="Change this user’s access?"
                    />
                  </>
                )}
              </div>
            )}
          </Card>
          <div className="grid2">
            <Card title="Role assignments">
              {user.assignments.map((a) => (
                <div className="between" key={a.id}>
                  <p>
                    {roleLabel(a)} · {a.scopeType}
                    {a.effectiveTo &&
                      " · Expires " + date(a.effectiveTo, member.organization.timezone)}
                  </p>
                  {user.id !== member.id && orgAccess(member, "roles.update") && (
                    <Form
                      {...props}
                      action="users.revokeRole"
                      label="Revoke role"
                      confirm={"Revoke " + a.role.name + " and end active sessions?"}
                    >
                      <input type="hidden" name="assignmentId" value={a.id} />
                    </Form>
                  )}
                </div>
              ))}
              <p>
                Use org for the Salesperson role. It limits sales records to their owner and shares
                the catalog.
              </p>
              {user.id !== member.id && orgAccess(member, "roles.update") && (
                <Form {...props} action="users.grant" label="Grant access">
                  <Field name="roleId" label="Role" options={options(assignable)} required />
                  <Field
                    name="scope"
                    label="Scope"
                    required
                    options={["own", "assigned", "team", "branch", "org"].map((s) => [s, s])}
                  />
                  <Field name="branchId" label="For branch scope" options={options(branches)} />
                  <Field name="teamId" label="For team scope" options={options(teams)} />
                </Form>
              )}
            </Card>
            <Card title="Teams">
              {user.memberships.map((m) => (
                <div key={m.id} className="between">
                  <p>{m.team.name}</p>
                  {user.id !== member.id && orgAccess(member, "users.update") && (
                    <Form
                      {...props}
                      action="users.removeTeam"
                      label="Remove"
                      confirm={"Remove from " + m.team.name + "?"}
                    >
                      <input type="hidden" name="membershipId" value={m.id} />
                    </Form>
                  )}
                </div>
              ))}
              {user.id !== member.id && orgAccess(member, "users.update") && (
                <Form {...props} action="users.team" label="Add to team">
                  <Field
                    name="teamId"
                    label="Team"
                    required
                    options={options(teams.filter((t) => t.branchId === user.primaryBranchId))}
                  />
                </Form>
              )}
            </Card>
          </div>
        </>
      );
    }
    const filter = { ...where, OR: [{ displayName: q }, { normalizedEmail: q }] };
    const users = await db.user.findMany({
      where: filter,
      ...list,
      include: {
        primaryBranch: true,
        assignments: {
          where: currentGrant(),
          include: { role: true, team: { select: { name: true } } },
        },
      },
      orderBy: { displayName: "asc" },
    });
    return (
      <>
        <Heading
          title="Staff"
          create={orgAccess(member, "users.create") ? ["/admin/users/new", "Add staff"] : undefined}
        />
        <Card>
          <Filter params={params} />
          <Table
            columns={["Name", "Email", "Branch", "Roles", "Status"]}
            rows={users.map((u) => [
              <Link key={u.id} href={"/admin/users/" + u.id}>
                {u.displayName}
              </Link>,
              u.normalizedEmail,
              u.primaryBranch?.name,
              u.assignments.map(roleLabel).join(", "),
              <Badge
                key={u.id}
                status={
                  u.mustChangePassword && u.status === "active"
                    ? "password_change_required"
                    : u.status
                }
              />,
            ])}
          />
          <Pager params={params} total={await db.user.count({ where: filter })} />
        </Card>
      </>
    );
  }
  if (section === "roles") {
    if (!item)
      return (
        <>
          <Heading title="Roles" create={["/admin/roles/new", "New role"]} />
          <Card>
            <Table
              columns={["Name", "Type", "Permissions"]}
              rows={roles.map((r) => [
                <Link key={r.id} href={"/admin/roles/" + r.id}>
                  {r.name}
                </Link>,
                r.isSystem ? "System" : "Custom",
                r.permissions.length,
              ])}
            />
          </Card>
        </>
      );
    const role = roles.find((r) => r.id === item);
    if (!role && item !== "new") notFound();
    if (role?.isSystem)
      return (
        <>
          <Heading title={role.name} />
          <Card title="System role">
            <Table
              columns={["Permission", "Maximum scope"]}
              rows={role.permissions.map((p) => [p.permissionKey, p.scopeType])}
            />
          </Card>
        </>
      );
    const keys = await db.permission.findMany({ orderBy: { key: "asc" } });
    return (
      <>
        <Heading title={role?.name || "New role"} />
        <Card>
          <Form action="roles.save" id={role?.id} version={role?.version} back="/admin/roles">
            <Field name="name" label="Role name" value={role?.name} required />
            <Field name="description" label="Description" value={role?.description} required />
            <div className="grid2">
              {keys
                .filter((k) => canGrantCustomPermission(member, k.key))
                .map((k) => (
                  <label className="check" key={k.key}>
                    <input
                      name="permission"
                      type="checkbox"
                      value={k.key}
                      defaultChecked={role?.permissions.some((p) => p.permissionKey === k.key)}
                    />
                    {k.key}
                  </label>
                ))}
            </div>
          </Form>
        </Card>
      </>
    );
  }
  if (section !== "teams" && section !== "branches") notFound();
  const isTeam = section === "teams";
  const managers = await db.user.findMany({
    where: { ...where, status: "active" },
    select: { id: true, displayName: true },
  });
  const rows = isTeam ? teams : branches;
  const selected = rows.find((r) => r.id === params.edit);
  const team = teams.find((r) => r.id === params.edit);
  return (
    <>
      <Heading title={isTeam ? "Teams" : "Branches"} />
      <Card>
        <Table
          columns={["Code", "Name", "Status", ""]}
          rows={rows.map((r) => [
            r.code,
            r.name,
            r.status,
            <Link key={r.id} href={"?edit=" + r.id}>
              Edit
            </Link>,
          ])}
        />
      </Card>
      <Card title={selected ? "Edit details" : isTeam ? "Create team" : "Create branch"}>
        <Form
          action={section + ".save"}
          id={selected?.id}
          version={selected?.version}
          back={"/admin/" + section}
        >
          <div className="grid2">
            <Field label="Name" name="name" value={selected?.name} required />
            <Field label="Code" name="code" value={selected?.code} required />
            <Field
              label="Manager"
              name="managerId"
              value={selected?.managerId ?? ""}
              options={managers.map((u) => [u.id, u.displayName])}
            />
            {isTeam && (
              <>
                <Field
                  name="branchId"
                  label="Branch"
                  required
                  options={options(branches)}
                  value={team?.branchId}
                />
                <Field
                  name="parentTeamId"
                  label="Parent team"
                  options={options(teams.filter((t) => t.id !== selected?.id))}
                  value={team?.parentTeamId ?? ""}
                />
              </>
            )}
          </div>
        </Form>
      </Card>
    </>
  );
}
