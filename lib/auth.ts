import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "@better-auth/prisma-adapter";
import { twoFactor } from "better-auth/plugins";
import { getDb } from "./db";
import { appName, appOrigin, enqueueMail, secret } from "./identity";

function configure() {
  const db = getDb();
  return betterAuth({
    appName,
    baseURL: appOrigin(),
    secret: secret(),
    database: prismaAdapter(db, { provider: "postgresql", transaction: true }),
    user: { modelName: "identity" },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 1800,
      sendResetPassword: async ({ user, token }) => {
        const member = await db.user.findUnique({ where: { authSubject: user.id, status: "active" } });
        if (member)
          await enqueueMail(
            db,
            member,
            "reset",
            "/reset-password#" + token,
            new Date(Date.now() + 1800000),
          );
      },
    },
    session: { expiresIn: 8 * 3600, updateAge: 1800 },
    verification: { storeIdentifier: "hashed" },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 60, max: 8 },
        "/request-password-reset": { window: 300, max: 3 },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const member = await db.user.findUnique({
              where: {
                authSubject: session.userId,
                status: "active",
                organization: { status: "active", archivedAt: null },
              },
              select: { id: true },
            });
            if (!member) return false;
          },
        },
      },
    },
    plugins: [twoFactor({ issuer: appName })],
  });
}
let provider: ReturnType<typeof configure> | undefined;
export function auth() {
  return (provider ??= configure());
}
