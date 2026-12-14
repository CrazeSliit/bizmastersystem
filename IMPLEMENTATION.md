# Implementation checklist

This tracks functional coverage of [the sales system specification](sales-system-architecture.md). Each row describes working behavior and the larger items still open. Milestones remain subject to the exit criteria in section 11. Business rules described here are development assumptions pending approval. No real users or sample sales are seeded automatically.

## Routes by milestone

| Step and route IDs | Implemented | Still open |
| --- | --- | --- |
| M0 AUTH-01–06 | Private setup, invitation activation, login, authenticator enrollment, recovery, reset, sign-out and expiry page | Mail provider, full audit of anonymous failures and session-expiry navigation |
| M0 WS-01–05 | Scoped dashboard, quick create, search, notifications, profile, theme and session management | Saved filters, alternative languages, delivery preferences and detailed dashboard comparisons |
| M0 AD-01–08 | Staff invitations, enable/disable, revoke sessions, role and team changes, branches, settings and scoped grants | Bulk staff actions, transfer on deactivation, full role lifecycle and configurable numbering |
| M0 ERR-01–03 | Denied access, Next missing-page and runtime error boundaries | Dedicated diagnostic error workflow |
| M1 SA-01–10 | Activity history, prospect capture, assignment, single conversion, lead stages and pipeline | Detailed stage gates, forecast history and drag controls |
| M1 FU-01–04 | Follow-ups, scheduling, reschedule, completion with activity, due jobs, monthly agenda | Recurrence, escalations and week view |
| M1 CU-01–04 | Customer details, primary contact and billing address, duplicate warning, CSV review and transactional import of up to 200 rows | Merge, multiple editable contacts, customer statement and import error files |
| M2 CAT-01–07 | Product publication, fixed packages, approval, default price lists, effective dates and overlap checks | Version family and customer or segment pricing, overrides and detailed price history |
| M2 QT-01–05, OR-01–02 | Quote lines, discounts, advance, approval digest, delivery and acceptance evidence, order creation, handover, print preview | Side-by-side revisions, stored PDF artifacts, configurable thresholds and customer delivery |
| M2 AP-01–02 | Scoped pending queue and review through the linked record with version and requester checks | Delegation, reassignment, escalation and decision filters |
| M3 BI-01–04 | Draft, split quantities, issue, number assignment, void guards, balance and printable documents | Finance-approved tax, numbering and accounting integration |
| M3 BI-05–11 | Recorded, posted, reconciled and reversed payments, signed allocation ledger, credit approval and aging | Unapplied cash, cross-invoice allocations, refund and post-payout correction flows, promises and reminders |
| M4 PJ-01–04 | Order eligibility, required checklist, board, hold, delivery and acceptance evidence | Dependency graph, milestones, ownership per task, payment gates and reopening |
| M4 RN-01–05 | Contract activation, period exclusion, renewal job, quote, split billing and clearance before renewal | Multiple independent entitlements per sale, amendment history, grace and lapse policies |
| M5 CM-01–04 | Commission from a posted payment and a published rate, approval and unique payout membership | Split recipients, tiers, caps, automatic batches and negative adjustments |
| M5 PF-01–06 | Employee targets, closed period calculation, review, publication, acknowledgment and locking | Weighted multi-metric scoring, benchmark and transfer rules, disputes and recalculation |
| M6 RP-01–03 | 16 report types, scoped rows, dates, charts, CSV and XLSX downloads, export history | Asynchronous large exports, complete historical dimension changes, dashboards with custom periods and fiscal comparisons |
| M6 AD-09–13 | Effective policy validation, templates, audit list, queue leases, retries, cancellation and basic health | Full policy simulator, external monitoring, alert delivery and recovery drills |

## Design decisions

- The existing Next.js App Router project uses Prisma on PostgreSQL. Better Auth manages identity and two-factor challenges. Application membership and role grants are loaded separately. Setup uses a private terminal and has no public signup.
- A shared relational work-record registry stores tenant, branch, owner, links, status, amount and version. Module-specific fields use validated JSONB. Separate tables store contacts, document lines, signed allocations, periods, payout membership, event history, jobs and access records. This differs from a table per module. SQL migrations enforce additional invariants that Prisma schema comparison alone cannot verify.
- Browser forms use server actions. The JSON routes share domain services and the transaction log. Serializable transactions retry write conflicts. Keys are unique per actor and organization, with the operation included in the payload digest. Successful keys currently remain in the database indefinitely.
- Calendar inputs use the organization timezone. Price lists include their last day, with higher numeric priority winning. Published package prices remain fixed. Tax is entered per product. The test rates are fictional. The calculator uses decimal arithmetic and half-up rounding to two places. Order discounts and partial invoices use cumulative allocation to preserve cents.
- One receipt currently settles one invoice. Orders and invoice targets use net line amounts. Payment targets use signed allocations by posting date. A commission is the proportional pre-tax invoice value collected times the published rate. Payouts record evidence only. Renewals require full billing and settlement.
- Images are decoded, re-encoded to WebP and privately stored in PostgreSQL. There is no external object store or malware scanning service. Documents use the browser print dialog. Exports are generated on demand with a 5,000 source row limit. The worker sends internal notifications. External communication and money movement are disabled.

## Test checklist

The browser command builds a private test database and runs the database checks, domain scenarios, browser workflow, API assertions and route smoke checks. The pricing suite runs separately. A check against one part of a scenario does not certify the rest of its acceptance criteria.

| Test IDs | Checks included | Further verification |
| --- | --- | --- |
| T01–04 | Login, bad password, MFA, invite and reset reuse, recovery reuse, isolation, revocation and self-disable denial | Throttle boundaries, expiry clock, other disabled sessions and full denial audit |
| T05–08 | Prospect entry, reassignment, competing conversions, invalid direct win, follow-up and activity deduplication | All source types, lost-stage requirements and chained next tasks |
| T09–12 | Decimal allocation, package pricing, conflicting lists, retired price, approval digest, self-approval rejection and competing acceptance | Expired acceptance and historical document comparisons |
| T13–16 | Competing invoice issue, overbilling, partial posting, reversals, two competing payments and split quantities | Multi-item rounding under load and finance reconciliation |
| T17–19 | Signed reversal, paid invoice credit rejection and void blocked by allocation | Unapplied and multi-invoice flows, credit correction |
| T20–23 | Task gate, recorded acceptance, renewal worker, uniqueness, leap and month-end arithmetic, activation gate | Dependency cycles, multiple service lines and crash restart |
| T24–27 | Commission math, payout reuse, paid reversal guard, zero target, invalid weights, review visibility, acknowledgment and lock | Tiers, transfer rules, scoring and overrides |
| T28–32 | Dashboard reconciliation, export grant denial, spreadsheet safety, private images, invalid files, competing job claims, idempotency and stale writes | Timezone cutovers, provider outage, lease expiry and loss of network |
| T33 | Keyboard login, mobile width and authenticated page smoke checks | Full keyboard, screen-reader and small-device audit |
| T34 | Fresh migrations and rollback of isolated database fixtures | Actual backup restoration and recovery rehearsal outstanding |
| T35 | Linked sale, invoice, payment, project, renewal, commission, payout, target and review with separate salesperson, manager, back-office, finance and checker identities | Domain tests use test memberships. Repeat as a full browser exercise with approved rules and user acceptance |

## Release requirements

Complete the remaining section 11.3 decisions with the owner, review authorization and financial behavior, and run UAT, load, accessibility and recovery tests before deployment. The CI workflow is defined locally. A hosted run requires the repository's CI service.
