import "server-only";

export const localOrigin = "http://127.0.0.1:3100";
export const localPort = 55871;
export const localUsers = [
  {
    email: "admin@bizmaster.test",
    name: "Local Admin",
    role: "System administrator",
  },
  { email: "sales@bizmaster.test", name: "Local Sales", role: "Salesperson" },
  {
    email: "tech@bizmaster.test",
    name: "Tech Hub",
    role: "Project officer",
    team: "TECH-HUB",
  },
  {
    email: "creative@bizmaster.test",
    name: "Creative Forge",
    role: "Project officer",
    team: "CREATIVE-FORGE",
  },
];

// The local launcher supplies the activated identity IDs, never their passwords.
export function localSeedMember(member: {
  normalizedEmail: string;
  authSubject: string | null;
}) {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.APP_BASE_URL !== localOrigin ||
    !process.env.BIZMASTER_LOCAL_SEEDS ||
    !member.authSubject
  )
    return false;
  try {
    const db = new URL(process.env.DATABASE_URL ?? "");
    const ids = JSON.parse(process.env.BIZMASTER_LOCAL_SEEDS);
    return (
      db.protocol === "postgresql:" &&
      db.host === `127.0.0.1:${localPort}` &&
      db.pathname === "/postgres" &&
      !db.search &&
      localUsers.some(
        ({ email }) =>
          email === member.normalizedEmail && ids[email] === member.authSubject,
      )
    );
  } catch {
    return false;
  }
}
