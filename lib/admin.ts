import "server-only";
import { currentGrant } from "./member.ts";
import { z } from "zod";
import { invite, staff, type Tx } from "./identity.ts";
import {
  canGrantCustomPermission,
  canAssignRole,
  isOrgAdmin,
  orgAccess,
  type Member,
} from "./permissions.ts";
import { hashPassword } from "better-auth/crypto";
import { divisions, operationsTeams } from "./operations.ts";
import { randomUUID } from "node:crypto";

export class InputError extends Error {}
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new InputError(message);
}
export const text = z.string().trim().min(1).max(255);
export const uuid = z.uuid();
export const version = z.coerce.number().int().positive();
export async function adminWrite(tx: Tx, member: Member, form: FormData) {
  const input = Object.fromEntries(form);
  const action = text.parse(input.action);
  const { organizationId, id: actorId } = member;
  const id = input.id ? uuid.parse(input.id) : undefined;
  const data = { organizationId, createdBy: actorId };
  const audit = { organizationId, actorId, action, requestId: randomUUID(), outcome: "success" };
  const scope = { organizationId };
  const where = { ...scope, id, version: id ? version.parse(input.version) : undefined };
  const setting = () => check(orgAccess(member, "settings.update"), "Access denied.");
  let path = "/admin/" + action.split(".")[0];
  if (action === "jobs.retry" || action === "jobs.cancel") {
    check(orgAccess(member, "jobs.update"), "Access denied.");
    const retry = action === "jobs.retry";
    await tx.job.update({
      where: { organizationId, id: uuid.parse(id), status: retry ? "failed" : "queued" },
      data: retry
        ? { status: "queued", attempts: 0, scheduledAt: new Date(), lastError: null }
        : { status: "cancelled" },
    });
  } else if (action === "profile.theme") {
    const theme = z.enum(["light", "dark"]).parse(input.theme);
    await tx.userPreference.upsert({
      where: { organizationId_userId: { organizationId, userId: actorId } },
      create: { ...data, userId: actorId, theme, locale: member.locale, dateFormat: "DD/MM/YYYY" },
      update: { theme },
    });
    path = "/profile";
  } else if (action === "profile.save") {
    const displayName = text.parse(input.name);
    const phone = z.string().trim().max(32).parse(input.phone);
    const theme = z.enum(["light", "dark", "system"]).parse(input.theme);
    const locale = z.enum(["en-LK", "en-GB", "en-US"]).parse(input.locale);
    await tx.user.update({
      where: { id: actorId, version: version.parse(input.version) },
      data: { displayName, phone, locale, updatedBy: actorId },
    });
    const values = {
      theme,
      locale,
      dateFormat: text.parse(input.dateFormat),
      notificationPreferences: { email: input.emailUpdates === "on" },
    };
    await tx.userPreference.upsert({
      where: { organizationId_userId: { organizationId, userId: actorId } },
      create: { ...values, ...data, userId: actorId },
      update: values,
    });
    path = "/profile";
  } else if (action === "profile.revoke") {
    await tx.session.deleteMany({
      where: { userId: member.authSubject!, id: text.parse(input.session) },
    });
    path = "/profile/security";
  } else if (action === "notifications.read") {
    await tx.notification.updateMany({
      where: { recipientId: member.id, organizationId, id },
      data: { readAt: input.unread ? null : new Date() },
    });
    path = "/notifications";
  } else if (action === "settings.save") {
    setting();
    const timezone = text.parse(input.timezone);
    try {
      Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      throw new InputError("Enter a valid time zone.");
    }
    await tx.organization.update({
      where: { id: organizationId, version: version.parse(input.version) },
      data: {
        name: text.parse(input.name),
        legalName: text.parse(input.legalName),
        timezone,
        updatedBy: actorId,
      },
    });
  } else if (action === "branches.save" || action === "teams.save") {
    setting();
    const values = {
      name: text.parse(input.name),
      code: text.parse(input.code).toUpperCase(),
      managerId: input.managerId ? uuid.parse(input.managerId) : null,
    };
    if (action === "branches.save") {
      if (id)
        await tx.branch.update({
          where: { ...where, id },
          data: { ...values, updatedBy: actorId },
        });
      else {
        const branch = await tx.branch.create({ data: { ...values, ...data } });
        await tx.team.createMany({ data: operationsTeams(organizationId, branch.id, branch.code) });
      }
    } else {
      const team = {
        ...values,
        branchId: uuid.parse(input.branchId),
        parentTeamId: input.parentTeamId ? uuid.parse(input.parentTeamId) : null,
      };
      if (id)
        await tx.team.update({ where: { ...where, id }, data: { ...team, updatedBy: actorId } });
      else await tx.team.create({ data: { ...team, ...data } });
    }
  } else if (action === "users.invite" || action === "users.create") {
    check(orgAccess(member, "users.create"), "Access denied.");
    const details = staff.parse(input);
    const branchId = uuid.parse(input.branchId);
    await tx.branch.findFirstOrThrow({
      where: { id: branchId, organizationId, status: "active", archivedAt: null },
    });
    const temporary = action === "users.create";
    if (temporary || input.initialRole)
      check(
        isOrgAdmin(member) && orgAccess(member, "roles.update"),
        "Only an organization administrator can provision staff.",
      );
    const choice = input.initialRole;
    const division = divisions.find((name) => name === choice);
    if (temporary || (isOrgAdmin(member) && orgAccess(member, "roles.update")))
      check(choice, "Choose a role.");
    if (choice)
      check(
        division || choice === "Salesperson" || choice === "System administrator",
        "You cannot assign this role.",
      );
    const role = choice
      ? await tx.role.findFirstOrThrow({
          where: {
            organizationId,
            isSystem: true,
            name: division ? "Project officer" : String(choice),
            status: "active",
            archivedAt: null,
          },
          include: { permissions: true },
        })
      : null;
    // Only new staff in a named operations team can receive this scoped grant.
    const team = division
      ? await tx.team.findFirst({
          where: { organizationId, branchId, name: division, status: "active", archivedAt: null },
          select: { id: true },
        })
      : null;
    check(!division || team, "Choose an active team in the selected branch.");
    const teamId = team?.id ?? null;
    if (role && !teamId) check(canAssignRole(member, role), "You cannot assign this role.");
    const subject = temporary ? randomUUID() : null;
    if (subject) {
      const password = z.string().min(12).max(128).parse(input.temporaryPassword);
      check(password.trim().length >= 12, "Use at least 12 characters.");
      await tx.identity.create({
        data: {
          id: subject,
          name: details.name,
          email: details.email,
          accounts: {
            create: {
              id: randomUUID(),
              providerId: "credential",
              accountId: subject,
              password: await hashPassword(password),
            },
          },
        },
      });
    }
    const user = await tx.user.create({
      data: {
        ...data,
        displayName: details.name,
        normalizedEmail: details.email,
        employeeCode: input.code ? text.parse(input.code) : null,
        primaryBranchId: branchId,
        authSubject: subject,
        status: temporary ? "active" : "invited",
        mustChangePassword: temporary,
        mfaRequired: true,
      },
    });
    if (role) {
      if (teamId)
        await tx.teamMembership.create({
          data: { ...data, teamId, userId: user.id, roleInTeam: "member" },
        });
      const grant = await tx.userRoleAssignment.create({
        data: {
          ...data,
          userId: user.id,
          roleId: role.id,
          teamId,
          scopeType: teamId ? "team" : "org",
        },
      });
      await tx.auditEvent.create({
        data: { ...audit, action: "users.grant", targetUserRoleAssignmentId: grant.id },
      });
    }
    if (temporary) await tx.auditEvent.create({ data: { ...audit, targetUserId: user.id } });
    else await invite(tx, user, actorId);
    return "/admin/users/" + user.id;
  } else if (action.startsWith("users.") && id) {
    check(orgAccess(member, "users.update"), "Access denied.");
    const target = await tx.user.findFirstOrThrow({ where });
    check(target.id !== actorId, "Ask another administrator to change your access.");
    if (action === "users.resend") await invite(tx, target, actorId);
    else if (action === "users.revokeRole") {
      check(orgAccess(member, "roles.update"), "Access denied.");
      const grant = await tx.userRoleAssignment.findFirstOrThrow({
        where: {
          id: uuid.parse(input.assignmentId),
          organizationId,
          userId: id,
          ...currentGrant(),
        },
        include: { role: true },
      });
      check(
        grant.role.name !== "System administrator" ||
          member.assignments.some(
            (a) => a.role.name === "System administrator" && a.scopeType === "org",
          ),
        "Another administrator is required.",
      );
      await tx.userRoleAssignment.update({
        where: { id: grant.id },
        data: { effectiveTo: new Date(), updatedBy: actorId },
      });
    } else if (action === "users.removeTeam") {
      const membership = await tx.teamMembership.findFirstOrThrow({
        where: {
          id: uuid.parse(input.membershipId),
          organizationId,
          userId: id,
          effectiveTo: null,
        },
      });
      const active = await tx.userRoleAssignment.count({
        where: { organizationId, userId: id, teamId: membership.teamId, effectiveTo: null },
      });
      check(!active, "Revoke the team’s role assignments first.");
      await tx.teamMembership.update({
        where: { id: membership.id },
        data: { effectiveTo: new Date(), updatedBy: actorId },
      });
    } else if (action === "users.team") {
      const teamId = uuid.parse(input.teamId);
      await tx.team.findUniqueOrThrow({
        where: {
          id: teamId,
          organizationId,
          status: "active",
          branchId: target.primaryBranchId ?? "",
        },
      });
      await tx.teamMembership.create({
        data: { ...data, userId: id, teamId, roleInTeam: "member" },
      });
    } else if (action === "users.grant") {
      check(orgAccess(member, "roles.update"), "Access denied.");
      const role = await tx.role.findUniqueOrThrow({
        where: { id: uuid.parse(input.roleId), organizationId, status: "active" },
        include: { permissions: true },
      });
      check(canAssignRole(member, role), "You cannot assign this role.");
      const scopeType = z.enum(["org", "branch", "team", "own", "assigned"]).parse(input.scope);
      if (role.isSystem && ["System administrator", "Salesperson"].includes(role.name))
        check(scopeType === "org", "Use org to apply this role’s built-in permission scopes.");
      const teamId = scopeType === "team" ? uuid.parse(input.teamId) : null;
      const branchId = scopeType === "branch" ? uuid.parse(input.branchId) : null;
      if (teamId)
        check(
          target.primaryBranchId &&
            (await tx.teamMembership.count({
              where: {
                organizationId,
                userId: id,
                teamId,
                effectiveTo: null,
                team: { status: "active", branchId: target.primaryBranchId },
              },
            })),
          "Add this colleague to the team first.",
        );
      if (branchId)
        await tx.branch.findUniqueOrThrow({
          where: { id: branchId, organizationId, status: "active" },
        });
      await tx.userRoleAssignment.create({
        data: { ...data, userId: id, roleId: role.id, scopeType, teamId, branchId },
      });
    } else if (action === "users.disable" || action === "users.enable") {
      check(
        target.status === (action === "users.disable" ? "active" : "disabled"),
        "Account state changed.",
      );
      const admin = await tx.userRoleAssignment.findFirst({
        where: {
          userId: id,
          organizationId,
          role: { name: "System administrator" },
          ...currentGrant(),
        },
      });
      check(
        !admin ||
          member.assignments.some(
            (a) => a.role.name === "System administrator" && a.scopeType === "org",
          ),
        "A second administrator is required.",
      );
      await tx.user.update({
        where: { ...where, id },
        data: { status: action === "users.disable" ? "disabled" : "active", updatedBy: actorId },
      });
    } else if (action !== "users.revoke") throw new InputError("Unsupported account action.");
    if (!["users.disable", "users.enable"].includes(action))
      await tx.user.update({ where: { ...where, id }, data: { updatedBy: actorId } });
    if (target.authSubject) await tx.session.deleteMany({ where: { userId: target.authSubject } });
    path += "/" + id;
  } else if (action === "roles.save") {
    check(orgAccess(member, "roles.update"), "Access denied.");
    const permissions = form.getAll("permission").map((p) => text.parse(p));
    check(
      permissions.every((key) => canGrantCustomPermission(member, key)),
      "Choose only permissions you hold that are available to custom roles.",
    );
    const roleValues = { name: text.parse(input.name), description: text.parse(input.description) };
    const role = id
      ? await tx.role.update({
          where: { ...where, id, isSystem: false },
          data: { ...roleValues, updatedBy: actorId },
        })
      : await tx.role.create({ data: { ...roleValues, ...data } });
    await tx.rolePermission.deleteMany({ where: { organizationId, roleId: role.id } });
    await tx.rolePermission.createMany({
      data: permissions.map((permissionKey) => ({
        ...data,
        roleId: role.id,
        permissionKey,
        scopeType: "org",
      })),
    });
    path += "/" + role.id;
  } else throw new InputError("Unsupported action.");
  await tx.auditEvent.create({
    data: { ...audit, targetUserId: action.startsWith("users.") ? id : undefined },
  });
  return path;
}
