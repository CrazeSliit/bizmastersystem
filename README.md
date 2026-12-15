# Bizmaster Solutions

A private sales workspace built with Next.js, Prisma, PostgreSQL and Better Auth. See [implementation and test coverage](IMPLEMENTATION.md) for the current limits of the workflows in [the architecture document](sales-system-architecture.md). The [API guide](API.md) covers authenticated requests.

## Persistent local development logins

Run `npm.cmd run dev:local` and open [the local login](http://127.0.0.1:3100/login). The first run starts a private PostgreSQL database, applies migrations and activates four accounts for administration, sales, Tech Hub and Creative Forge. Use `npm.cmd run seed:dev` for setup alone while this server is stopped.

Read the generated passwords in a private PowerShell window.

```powershell
Get-Content -Raw "$env:LOCALAPPDATA\Bizmaster\dev\users.json" | ConvertFrom-Json | Format-Table email,password
```

Keep this plaintext file private. Restarting reuses the same database and credentials. Editing the file does not reset a password. Only these four activated identities skip MFA enrollment in this instance. If you explicitly enable two-factor authentication, sign-in still requires it. Ordinary `npm.cmd run dev` continues using your configured database and MFA policy.

## Temporary administrator for local development

On an empty workspace, `npm.cmd run seed:temp-admin` seeds Bizmaster Solutions and invites `temp-admin@example.invalid` with the System administrator role only. Run `npm.cmd run mail:local` in a private terminal, open that account’s activation link, set a password and enroll MFA. The invitation and access expire together 24 hours after seeding. Rerunning the seed leaves existing users and deadlines unchanged.

Run `npm.cmd run setup` for your permanent administrator before inviting other staff. This works while the temporary user is the only staff member, even after its grant expires.

## First sign-in on this Windows machine

1. Use a private PowerShell window in the project folder. If the dev server is already running, use that instance. Otherwise run `npm.cmd run dev`. The default address is [localhost:3000](http://localhost:3000). Use the exact origin configured in `APP_BASE_URL`.
2. In a second window run `npm.cmd run setup`. Enter the first administrator’s name and email locally. The setup creates Bizmaster Solutions and a Main office branch on a fresh database.
3. Choose `y` for Executive access only if that administrator should also manage sales and financial records. The default `N` gives the administrator access to administration, the full catalog and read-only monitoring of sales, operations, performance and finance. On the dashboard, salesperson totals follow record ownership and invoice balances follow the originating order or renewal. Activity history follows the staff member who performed each action. Administrators can publish products, packages and price lists directly. Use **Unpublish and edit** to return a live item to draft, then publish again after saving. Only a System administrator can add products under **Customers and catalog → Products**. Publish the draft so salespeople can select it in quotes. Organization administrators can assign the built-in System administrator and Salesperson roles. When creating staff, they can also assign Project officer access scoped to Tech Hub or Creative Forge. Other role grants require the grantor to hold the permissions being assigned. For an admin-only first account you can privately invite a second authorized administrator with both roles in the same setup. If neither receives Executive access, there will be no one who can delegate Sales manager or Finance roles in the app.
4. Open the single-use activation link from that terminal within 24 hours. Set a password, sign in, enroll an authenticator and save the recovery codes privately. If the first invitation expires before activation, repeat setup with the same email. Setup will not change the initial grants on a retry.
5. Open **Administration > Staff > Add staff**. Select a branch and choose **Tech Hub**, **Creative Forge**, **Salesperson** or **Admin**. The first two choices automatically add the staff member to that team in the selected branch. Enter or generate a temporary password and copy it before creating the account. Share it privately. The new staff member must replace it on first sign-in before setting up an authenticator. Alternatively, select **Use email invitation** to send an activation link through the configured mail workflow.
6. Run `npm.cmd run worker` in its own terminal for reminders, approvals, expiries and renewal jobs. Use `npm.cmd run worker -- --once` to drain due work and exit.

In local development, `npm.cmd run mail:local` displays pending invitation and reset links for the configured database. Treat the output as credentials. This command is for trusted operators only. No external mail provider is configured.

## Fresh checkout

Use Node 26 with npm and Chrome on Windows. Keep the ignored environment file private. If one already exists, preserve it. On a fresh checkout copy `.env.example` to `.env` and fill in the pooled `DATABASE_URL`, direct `DIRECT_URL`, exact origin and a unique high-entropy `AUTH_SECRET` of at least 32 characters. Use a dedicated empty PostgreSQL database that permits the migrations, including the btree_gist extension.

```powershell
npm.cmd ci
npx.cmd --no-install prisma validate
npx.cmd --no-install prisma migrate deploy
npm.cmd run dev
```

Run the setup steps above. Prisma Client is generated by postinstall. After a schema edit run `npx.cmd --no-install prisma generate`. Review migrations before applying them to any database with existing data.

## Verification

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:browser
```

The browser suite starts a temporary PostgreSQL instance on loopback port 55869, applies migrations, tests database invariants, then starts the production build on port 3459. It uses synthetic accounts, secrets and financial examples. Keep both ports available. Set `VISUAL_CHECK=yes` to capture test dashboard screenshots in `.next`. Running `npm.cmd run test:db` separately targets the configured database and rolls back its fixtures.

## Operational limits

The initial business settings and sample test rules need owner review. Confirm invoice numbering, pricing, tax, collections, evaluation rules, staff access, retention and recovery before using live records. Never paste real connection strings or activation links into issues or commits. Replace any exposed credentials at the provider and update the private environment file. No deployment or external delivery is configured.
