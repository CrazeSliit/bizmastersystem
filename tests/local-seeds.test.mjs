import assert from "node:assert/strict";
import test from "node:test";
import {
  localOrigin,
  localPort,
  localSeedMember,
  localUsers,
} from "../lib/local-seeds.ts";

test("only activated local seed identities qualify in isolated development", () => {
  const member = {
    normalizedEmail: localUsers[0].email,
    authSubject: "seed-id",
  };
  const env = {
    NODE_ENV: "development",
    APP_BASE_URL: localOrigin,
    DATABASE_URL: `postgresql://postgres@127.0.0.1:${localPort}/postgres`,
    BIZMASTER_LOCAL_SEEDS: JSON.stringify({
      [member.normalizedEmail]: "seed-id",
      "other@bizmaster.test": "other-id",
    }),
  };
  const previous = { ...process.env };
  try {
    Object.assign(process.env, env);
    assert.equal(localSeedMember(member), true);
    assert.equal(
      localSeedMember({ ...member, authSubject: "replacement" }),
      false,
    );
    assert.equal(
      localSeedMember({
        normalizedEmail: "other@bizmaster.test",
        authSubject: "other-id",
      }),
      false,
    );
    for (const override of [
      { NODE_ENV: "production" },
      { APP_BASE_URL: "http://localhost:3000" },
      { DATABASE_URL: "postgresql://remote.example/postgres" },
      { BIZMASTER_LOCAL_SEEDS: "" },
      { BIZMASTER_LOCAL_SEEDS: "invalid" },
    ]) {
      Object.assign(process.env, env, override);
      assert.equal(localSeedMember(member), false);
    }
  } finally {
    for (const key of Object.keys(env)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
