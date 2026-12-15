"use client";

import { divisions } from "@/lib/operations";
import { useState } from "react";
import { Copy, Eye, EyeOff, RefreshCw } from "lucide-react";

type Choice = { id: string; name: string };
export function StaffRole({
  branches,
  roles,
  teams,
  primaryBranchId,
}: {
  branches: Choice[];
  roles: string[];
  teams: (Choice & { branchId: string })[];
  primaryBranchId: string | null;
}) {
  const [branch, setBranch] = useState(branches.find((b) => b.id === primaryBranchId)?.id ?? "");
  const [role, setRole] = useState("");
  const available = teams.filter((t) => t.branchId === branch);
  return (
    <>
      <label>
        Branch
        <select
          name="branchId"
          required
          value={branch}
          onChange={(e) => {
            setBranch(e.target.value);
            setRole("");
          }}
        >
          <option value="">Choose branch</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      {roles.length > 0 && (
        <label>
          Role
          <select
            name="initialRole"
            required
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
            <option value="">Choose role</option>
            {divisions.map((name) => (
              <option
                key={name}
                value={name}
                disabled={
                  !roles.includes("Project officer") ||
                  !available.some((team) => team.name === name)
                }
              >
                {name}
              </option>
            ))}
            <option value="Salesperson" disabled={!roles.includes("Salesperson")}>
              Salesperson
            </option>
            <option value="System administrator" disabled={!roles.includes("System administrator")}>
              Admin
            </option>
          </select>
        </label>
      )}
    </>
  );
}

export function TemporaryPassword() {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [message, setMessage] = useState("");
  function update(value: string) {
    setPassword(value);
    setMessage("");
  }
  return (
    <div className="stack">
      <label>
        Temporary password
        <input
          type={show ? "text" : "password"}
          name="temporaryPassword"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
          placeholder="At least 12 characters"
          value={password}
          onChange={(e) => update(e.target.value)}
        />
      </label>
      <div className="row">
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const bytes = crypto.getRandomValues(new Uint8Array(18));
            update(
              btoa(String.fromCharCode(...bytes))
                .replaceAll("+", "-")
                .replaceAll("/", "_"),
            );
            setShow(true);
          }}
        >
          <RefreshCw /> Generate
        </button>
        <button type="button" className="secondary" onClick={() => setShow(!show)}>
          {show ? <EyeOff /> : <Eye />} {show ? "Hide" : "Show"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={!password}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(password);
              setMessage("Copied");
            } catch {
              setMessage("Select the password and copy it manually.");
            }
          }}
        >
          <Copy /> Copy
        </button>
        <span role="status">{message}</span>
      </div>
      <p>
        Copy the password before saving and share it privately. The new user must replace it at
        first sign-in, then set up two-step verification.
      </p>
    </div>
  );
}
