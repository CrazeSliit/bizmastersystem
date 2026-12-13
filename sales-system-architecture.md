# Sales & Business Performance Management System (SBPMS)

**Master System Architecture, UI/UX Specification, Database Design and Implementation Requirements**  
Version: 1.0 | Status: Proposed build specification | Platform: Responsive internal web application

> This document is the implementation brief for a developer or AI coding agent. Build a functional, database-backed application, not merely a dashboard mockup. All pages, buttons, filters, dialogs, forms, permissions, state transitions, calculations and integrations must work against persistent data. Where this document gives a proposed policy, make it configurable rather than hardcoding a business assumption.

## 0. Document scope and assumptions

The original handwritten concept and subsequent integrated diagram define sales activity (prospecting by observation, referral and contacts; leads; quotations; invoices with advance/completed payment), follow-ups (prospects, leads, quotations and payments), sales performance (volume, targets and salesperson evaluation), a back-office client base (customer, product, pricing and custom packages), pending projects, renewal collections by year and commission. This specification expands that concept into implementable screens and technical rules. Some handwritten labels, including target periods and custom package fields, are unclear; the detailed definitions below are proposed interpretations, not confirmed business policies.

Proposed defaults: internal staff-facing web app; one company initially, with optional branches; English UI with translation-ready strings; LKR currency, Asia/Colombo business timezone, configurable fiscal year and tax settings; no customer self-registration or public shopping cart. A customer portal, mobile-native app, external accounting sync and online payment gateway are future optional integrations. No actual tax rates, prices, employee weights, commission agreements or company branding were supplied. Do not invent production values. Sample values are demonstration only. All requirements in this document are proposed unless specifically identified as originating in the sketch.

### Contents

1. Product goals and architecture
2. Roles and authorization
3. Global design system and component behavior
4. Navigation and complete page inventory
5. Page-by-page functional specification
6. Business workflows and state machines
7. Data model and database integrity
8. Backend/API contract
9. Calculations, reporting and notifications
10. Security, infrastructure and operations
11. Tests, delivery milestones and AI build instructions

---

## 1. Product goals and architecture

### 1.1 Objectives

- Capture all sales activity and source attribution from initial prospecting through a closed sale.
- Manage follow-ups as tasks linked to the same business records, never duplicate the customer merely to track a follow-up.
- Convert qualified leads into quotations, accepted quotations into sales/orders and orders into invoices and projects.
- Track invoices, advance payments, partial payments, outstanding balances, collections and credit notes separately from booked sales.
- Maintain a single customer view, with products, negotiated pricing, history, projects, contracts and renewals.
- Plan and evaluate employees using daily, weekly, monthly and annual targets, sales results and quality of activity.
- Calculate commissions from approved policies and auditable qualifying transactions.
- Give management real-time, permission-scoped operational and financial insights.

### 1.2 Single integrated functional architecture

```mermaid
flowchart TD
    U[Staff user] --> AUTH[Login / MFA / Session]
    AUTH --> RBAC[Role and record scope enforcement]
    RBAC --> DASH[Role based dashboard]
    DASH --> SA[Sales activity]
    DASH --> FU[Follow up center]
    DASH --> SP[Sales performance]
    DASH --> BO[Back office]
    DASH --> AD[Administration]
    SA --> PR[Prospecting: observation / referral / contact]
    PR --> LE[Qualified lead / opportunity]
    LE --> QU[Quotation and version approvals]
    LE --> LO[Lost / disqualified]
    QU --> SO[Accepted quote / sales order]
    SO --> INV[Invoice]
    INV --> PAY[Advance / partial / full payment]
    PAY --> COL[Outstanding collections]
    FU -.-> PR
    FU -.-> LE
    FU -.-> QU
    FU -.-> INV
    BO --> CU[Central customer database]
    PR --> CU
    SO --> CU
    BO --> CAT[Products / packages / custom prices]
    CAT --> QU
    SO --> PJ[Pending / active / delivered projects]
    PJ --> CT[Service contract]
    SO --> CT
    CT --> RN[Year 1 / Year 2 / Year 3+ renewals]
    RN --> INV
    RN --> FU
    PAY --> CM[Commission eligibility]
    CM --> CP[Commission approval and payout]
    SP --> TG[Targets]
    SP --> EV[Employee evaluation]
    SA --> RP[Reports and analytics]
    FU --> RP
    PAY --> RP
    PJ --> RP
    RN --> RP
    CP --> RP
    TG --> RP
    EV --> RP
    RP --> DASH
    AD --> CFG[Users / roles / policies / audit / settings]
    CFG -.-> RBAC
```

### 1.3 Technical architecture (recommended, replaceable)

Use a modular monolith first, with explicit domain boundaries. Microservices are not required to make a CRM work. Suggested stack: TypeScript, Next.js/React for responsive UI and server-side API, PostgreSQL, Prisma or equivalent migrations/ORM, a background worker with a durable database-backed job queue (Redis optional), private object storage for documents, and an established authentication library/provider. Use a transactional mail provider behind an adapter. Do not implement custom cryptographic primitives. Use one stack consistently; if the existing repository uses another mature stack, preserve it and map the same contracts.

```mermaid
flowchart LR
    B[Browser / mobile browser] --> E[HTTPS reverse proxy]
    E --> W[Web UI / API server]
    W --> A[Authentication / policy middleware]
    A --> M[Domain modules and transactions]
    M --> DB[(PostgreSQL)]
    M --> FS[(Private object storage)]
    M --> OB[(Outbox / job table)]
    OB --> WK[Background worker]
    WK --> DB
    WK --> FS
    WK --> EM[Email adapter]
    WK --> NT[In-app notifications]
    M --> LG[Structured logs / monitoring]
    WK --> LG
```

Domain modules: identity, organization, CRM, activity, tasks, catalog, sales, billing, projects, subscriptions, incentives, analytics, approvals, notifications, audit, documents and administration. Modules own their state transitions; the API and UI never bypass them. Transactions include business changes, audit records and outbox events. Background side effects run after commit and are idempotent.

Suggested repository layout:

```text
app/                     # route groups: auth, authenticated workspace
components/              # accessible shared UI primitives and domain widgets
modules/                 # domain services, schemas, repositories, policies
  auth/ crm/ activities/ followups/ catalog/ sales/ billing/
  projects/ renewals/ commissions/ performance/ reporting/
  approvals/ notifications/ administration/ audit/
server/                  # API adapters, middleware, authorization, jobs
prisma/                  # schema, migrations, non-production seed
workers/                 # outbox, reminders, renewals, reports
public/                  # non-sensitive static assets only
tests/                   # unit, integration, e2e, accessibility
infra/                   # container, deployment and backup configuration
.env.example             # variable names, no real credentials
README.md                # setup and operating instructions
```

---

## 2. Roles, permissions and record scopes

### 2.1 Roles

| Role | Default record scope | Main responsibility |
|---|---|---|
| System administrator | Organization | Identity, roles, policies and configuration; business access granted explicitly |
| Owner / executive | Organization | Business overview, approved reports and strategic targets |
| Sales manager | Assigned team/branch | Pipeline, assignments, approvals, performance and coaching |
| Salesperson | Owned/assigned records | Prospecting, leads, activities, quotes and follow-ups |
| Back-office officer | Assigned branch/records | Customer data, sales handover, projects and renewals |
| Finance officer | Authorized branch/organization | Invoice posting, payments, reconciliation, credit notes and commission finance |
| Project officer | Assigned projects | Tasks, milestones, delivery and acceptance |
| Auditor / read-only | Explicit scope | Review business and audit history without editing |

A user may have multiple roles; effective permissions are explicit grants restricted to the associated scope. Admin does not automatically receive unrestricted financial data. The server checks permission and record scope on every request, export, attachment download and background operation. Hide disallowed controls in UI, but never treat hiding as enforcement.

### 2.2 Permission catalogue

Use permission keys with scope (`own`, `assigned`, `team`, `branch`, `org`). CRUD is split into `view`, `create`, `update`, `archive`; sensitive actions have individual keys. Suggested domain keys:

| Domain | Actions beyond standard read/write |
|---|---|
| users, roles | invite, deactivate, revoke_session, assign_role |
| prospects, leads, customers | convert, merge, reassign, export, view_sensitive |
| activities, followups | complete, reopen, assign, cancel |
| catalog, packages | publish, retire, override_price, view_cost |
| quotations | submit, approve, reject, send, accept, revise, cancel |
| orders | confirm, cancel, handover |
| invoices | issue, void, credit, export |
| payments | record, post, reverse, reconcile, export |
| projects | assign, start, approve_delivery, close, cancel |
| renewals | generate, quote, approve_terms, renew, decline, cancel |
| commissions | calculate, view_own, approve, payout, reverse |
| targets, evaluations | assign, lock, publish, acknowledge, override |
| reports | view, export, schedule, view_financial |
| settings, audit | manage, view, export, restore_request |

### 2.3 Default grant matrix (proposed)

`O` own/assigned, `T` team, `B` branch, `A` organization, `R` read-only within authorized scope, `-` none. This is an illustrative capability matrix; specific transition permissions remain required.

| Area | Executive | Sales manager | Salesperson | Back office | Finance | Project officer | Auditor |
|---|---|---|---|---|---|---|---|
| Sales CRM | R | T | O | B | R | - | R |
| Follow-ups | R | T | O | B | O | O | R |
| Quotes | R | T | O | R | R | - | R |
| Invoices & payments | R | R | R (assigned limited) | R | B | - | R |
| Projects | R | R | R (assigned) | B | R | O | R |
| Renewals | R | T | O | B | B (billing) | - | R |
| Commission | R | R (team) | O (own read) | - | B | - | R |
| Targets/evaluation | A | T | O (read/ack) | - | - | - | R |
| Audit | R (authorized) | - | - | - | R (finance events) | - | R |

Approval separation: a requester cannot approve their own exception unless an explicit, audited emergency policy authorizes it. Payout and payment reversal should support maker/checker approvals. Role assignments are scoped and audited. Users cannot grant permissions they do not hold. Account deactivation revokes sessions, not historical business records.

---

## 3. Global UI/UX design system

### 3.1 Layout and visual tokens

Responsive desktop-first web app. Desktop sidebar 248px expanded / 72px collapsed; header 64px; content width fluid with 24px padding. Tablet collapses sidebar; mobile uses drawer, sticky primary action when appropriate, stacked fields and horizontally scrollable dense tables with a card alternative. No horizontal page overflow. Suggested brand palette: navy #172554, primary #2563EB, neutral background #F8FAFC, white surfaces, text #0F172A, secondary #475569; success #15803D, warning #B45309, danger #B91C1C, info #0369A1. Dark mode optional with equivalent contrast. Use readable sans-serif, 14–16px body, 24–30px page title, 16–18px section title; 4/8px spacing grid, 8px controls radius, 12px card radius. Status always uses text and not color alone. Design accessible keyboard focus, labels, contrast, reduced motion and screen-reader announcements.

### 3.2 Authenticated application shell

- Sidebar: company logo/name, branch selector (only allowed branches), navigation groups, icons with labels, active indicator, expand/collapse button, mobile close button and version footer.
- Header: breadcrumbs, global search button/input, quick-create menu (prospect, lead, activity, follow-up, quote subject to grants), notifications bell with unread count, user avatar menu (profile, settings, sign out), optional help link.
- Page header: title, short context, back link where appropriate, permission-aware primary action and secondary actions. Breadcrumb includes linked parent and current record number/name.
- Body: KPI cards, tabs, filter toolbar, list/table or detail panels; page footer shows pagination and total where available.
- Global notifications: toast for success/error, inline validation, retryable error panels. Never display raw stack traces, tokens or confidential fields.

### 3.3 Reusable components (required across pages)

| Component | Elements and behavior |
|---|---|
| DataTable | Column headings; sortable columns; selection checkbox; row action menu; sticky header; visible columns picker; pagination (25/50/100); total; server-side search/filter/sort; empty, loading, no-results, permission-error states; bulk actions only where authorized. Selection reset or explicit cross-page selection when filters change. |
| FilterBar | Search input with clear, 300ms debounce; date range; owner/team/branch, status, source and domain filters as relevant; apply/reset; active filter chips; URL query persistence; optional named saved views scoped to user. |
| FormField | Label, required indicator, hint, accessible error, input/textarea/date/select, server and client validation; keyboard and screen-reader support. |
| EntityPicker | Searchable, paginated allowed records; selected chips; clear; create shortcut only if granted; displays distinguishing IDs; prevents invalid cross-branch links. |
| MoneyInput | Currency code, decimal input, locale-aware display, exact decimal normalization; no float arithmetic; validate scale and bounds. |
| Date/TimePicker | Local date/time display with timezone context; stored timestamps UTC; all-day dates remain dates; no past dates for new tasks unless backdating is authorized. |
| StatusBadge | Human-readable label mapped from canonical backend enum; includes accessible name. |
| KPICard | Metric name, exact formatted value, period, optional comparison and tooltip with formula; clickable drilldown only where authorized. |
| ChartPanel | Title, date/grouping filters, legend, tooltip, accessible data table, empty/no access state; export if granted. |
| ConfirmDialog | Title, consequence, cancel/confirm; reason mandatory for sensitive changes; disables duplicate submit; focus restoration. |
| Drawer / Modal | Title, close, form fields or details, sticky save/cancel, escape/overlay handling, unsaved-changes warning and focus trap. |
| Timeline | Chronological actor, timestamp, event type, summary and record link; paginated; masks sensitive metadata. |
| AttachmentPanel | File name, type, size, uploader, date, scan status, upload/progress/retry, preview/download/delete if allowed; private storage, signed short-lived downloads. |
| CommentsPanel | Text input, internal visibility label, submit, list of author/date/text, edit own or moderate per permission; escape/sanitize content. |
| ApprovalPanel | Requested by, threshold reason, status, approver, decision timestamps, notes; approve/reject buttons if permitted. |
| ExportDialog | Format CSV/XLSX/PDF where supported, columns, filtered vs selected scope, confirmation, job progress and expiring download. |
| EmptyState | Explain whether no records or no search match; relevant create/reset action only. |
| LoadingState | Skeleton, aria-busy; preserve layout; do not show fake numbers. |
| ErrorState | Human-friendly problem, retry, request reference ID; preserve form values for retry. |
| UnsavedChangesGuard | Warn on navigation or dialog close; save/discard/stay where appropriate. |
| DocumentPreview | Printable A4 invoice/quote/order, company information, customer details, items, totals, terms, version and download/print buttons. |
| ActivityComposer | Type, linked record, date/time, outcome, notes, optional follow-up due date; save atomically. |
| NotificationItem | Type, title, body, time, unread indicator, permitted record link and mark read action. |

Shared form rules: trim text, enforce documented types and maximum lengths, allow null only where optional, sanitize free text, prevent double submission, server returns field errors, use optimistic concurrency version for edits. `Save` validates and persists; `Save & New` resets only after success; `Cancel` does not write; archive uses confirmation. Do not silently discard unsaved data.

Table row default click opens detail page; separate action button does not trigger row navigation. All bulk operations show count and confirmation and return per-record failures. Charts use the same filters as drilldowns. No fake metrics or dead buttons.

### 3.4 Common page contract

Every list page inherits PageHeader + FilterBar + DataTable + pagination + permission-aware row actions + loading/empty/error states. Every detail page inherits header (record ID, status, action menu), summary, relevant tabs, timeline, and permitted attachments/comments. Every create/edit page inherits field labels, validation, save/cancel, dirty guard and server errors. Each page section below defines additional page-specific controls. Pages must not repeat global shell code. Tabs and dialogs are not separate routes unless listed; they must support keyboard access and browser history where appropriate.

---

## 4. Navigation and route inventory

The following routes define the required initial application, including standalone forms and utility pages. `:id` denotes a validated opaque record ID. Under a protected route, redirect unauthenticated visitors to login using a validated same-origin return path; denied users see the 403 page. Lists are accessible only with matching view permissions. The home route redirects authenticated users to `/dashboard`.

| Group | Routes |
|---|---|
| Authentication | `/login`, `/forgot-password`, `/reset-password`, `/activate-account`, `/mfa`, `/session-expired` |
| Workspace | `/dashboard`, `/search`, `/notifications`, `/profile`, `/profile/security` |
| Sales activity | `/sales/activities`, `/sales/activities/new`, `/sales/activities/:id`, `/sales/prospects`, `/sales/prospects/new`, `/sales/prospects/:id`, `/sales/leads`, `/sales/leads/new`, `/sales/leads/:id`, `/sales/pipeline` |
| Follow-up center | `/followups`, `/followups/new`, `/followups/calendar`, `/followups/:id` |
| Customers | `/customers`, `/customers/new`, `/customers/:id`, `/customers/import` |
| Products/packages | `/catalog/products`, `/catalog/products/new`, `/catalog/products/:id`, `/catalog/packages`, `/catalog/packages/new`, `/catalog/packages/:id`, `/catalog/price-lists` |
| Quotations | `/quotes`, `/quotes/new`, `/quotes/:id`, `/quotes/:id/edit`, `/quotes/:id/preview` |
| Orders | `/orders`, `/orders/:id` |
| Billing | `/invoices`, `/invoices/new`, `/invoices/:id`, `/invoices/:id/preview`, `/payments`, `/payments/new`, `/payments/:id`, `/collections`, `/credit-notes`, `/credit-notes/new`, `/credit-notes/:id` |
| Projects | `/projects`, `/projects/new`, `/projects/:id`, `/projects/board` |
| Renewals | `/contracts`, `/contracts/:id`, `/renewals`, `/renewals/calendar`, `/renewals/:id` |
| Commission | `/commissions`, `/commissions/:id`, `/commissions/payouts`, `/commissions/payouts/:id` |
| Performance | `/performance`, `/performance/targets`, `/performance/targets/new`, `/performance/targets/:id`, `/performance/employees/:id`, `/performance/evaluations/:id` |
| Reports | `/reports`, `/reports/:type`, `/reports/exports` |
| Approvals | `/approvals`, `/approvals/:id` |
| Administration | `/admin/users`, `/admin/users/new`, `/admin/users/:id`, `/admin/roles`, `/admin/roles/:id`, `/admin/teams`, `/admin/branches`, `/admin/settings`, `/admin/policies`, `/admin/templates`, `/admin/audit`, `/admin/jobs`, `/admin/system` |
| Error routes | `/403`, `/404`, `/500` |

Sidebar groups: Overview; Sales (Activities, Prospects, Leads, Pipeline, Quotes, Orders); Follow-ups (List, Calendar); Customers; Catalog; Finance (Invoices, Payments, Collections, Credit Notes); Back Office (Projects, Contracts, Renewals); Commissions; Performance; Reports; Approvals; Administration. Hide groups with no accessible routes. Profile and notifications are header utilities. New, detail and preview routes are reached from lists, quick-create and cross-links.

---

## 5. Detailed page and element specifications

### 5.1 Authentication and workspace pages

#### AUTH-01 `/login` — Login

- Layout: centered authentication card with company logo/title, heading `Sign in`, subtitle, optional environment indicator, footer privacy/support links configured by admin.
- Fields: email/username (required; valid normalized email for default login), password (required, masked), show/hide password icon, optional `Keep me signed in` checkbox governed by policy.
- Controls: primary Sign in (disabled while submitting), Forgot password link, no public register link. Enter submits. Password manager autocomplete supported.
- Behavior: validate fields; authenticate through provider; check active account; if MFA enrolled/required, issue short-lived pre-auth challenge and navigate to `/mfa`; otherwise rotate session and redirect to allowed return path/dashboard. Failed login returns generic message, not existence of account. Rate-limit and audit security events.
- States: invalid credentials, rate limit, disabled account (generic support message), network error, expired activation, session already active. Never display demo credentials in production.

#### AUTH-02 `/forgot-password` — Request reset

Logo, heading, instruction, email field, Send reset link, Back to login. Always return generic success regardless of account existence; cooldown and rate limits. Send only to verified account address via provider. Token is random, single-use, short-lived and stored hashed or managed by provider. Do not include user PII in query other than opaque token.

#### AUTH-03 `/reset-password` — Reset

New password, confirm password, show/hide toggles, policy hints, submit, back to login. Validate token expiration/consumption, password match and policy; revoke existing sessions after reset; show success and link to login. Invalid/expired token state provides request-new-link action.

#### AUTH-04 `/activate-account` — Staff invitation

Invitation token, read-only invited email, display name (if not set), new password/confirm, optional required terms acknowledgment, Activate account. Verify token and invitation status, prevent role or branch modification, consume token once, route to MFA enrollment if required or login. Expired invitation directs user to administrator.

#### AUTH-05 `/mfa` — Challenge / enrollment

Challenge view: 6-digit authenticator code or recovery code, Verify, Use recovery code toggle, Back to login. Enrollment view for authenticated or restricted onboarding session: QR, manual setup secret with copy control, code input, Confirm enrollment, one-time recovery codes download/copy and acknowledgment. Mask secret outside enrollment, rate-limit attempts, never log codes. Enforced privileged users cannot skip enrollment.

#### AUTH-06 `/session-expired`

Message, Sign in again button, safe return-path handling. Do not save sensitive unsent forms in browser storage; if session expires while editing show reauthentication option and preserve draft only in memory where safe.

#### WS-01 `/dashboard` — Role-based dashboard

- Header: greeting/name, scope badge, period preset (today/this week/this month/quarter/custom), branch/team selectors if allowed, Refresh, authorized Export.
- Executive widgets: net booked sales, net invoiced value, posted collections, outstanding receivables, target attainment, won leads, win rate, upcoming renewals and project delays. Show target comparison and formulas. Each card links to filtered detail report.
- Salesperson widgets: today's tasks, overdue follow-ups, new prospects, open leads, quotes awaiting decision, own target progress, own eligible commission (only if granted). Manager widgets: team leaderboard, target gaps, overdue assignments, approval queue and pipeline by stage.
- Finance widgets: outstanding aging, today's posted payments, pending posting/reconciliation, pending commission payouts. Back-office widgets: pending projects, upcoming contract renewals, overdue delivery, handover queue.
- Charts: sales vs target, activity trend, funnel (cohort-based), collections trend, renewal status and project status where authorized. Table snippets: upcoming tasks, recent activity, pending approvals. Show `View all` links with filters.
- No role may obtain hidden values through aggregated endpoints. No data state displays zero only when known, otherwise `—`.

#### WS-02 `/search`

Search input, category tabs (customers/prospects/leads/quotes/orders/invoices/projects/contracts), filter by permitted branch, result count, paginated result cards showing record ID, safe title, status, date, matched snippet, record link. Minimum search length 2, debounce, permission-filter results at query time; mask sensitive identifiers. No global search across other organizations.

#### WS-03 `/notifications`

Tabs All/Unread; category filter; notification list with read state, timestamp, source link; Mark read/unread, Mark all as read, pagination. Opening marks read only after successful action. Stale/deleted record gives safe message. Preferences link to profile. Header bell opens preview of latest items and View all.

#### WS-04 `/profile`

Avatar upload/remove, name, verified email (read-only unless secure change workflow configured), phone optional, locale, timezone display, date format, theme, notification preferences by event/channel, Save changes. Read-only role/team/branch summary. No self-role changes. Avatar file uses secure attachment handling.

#### WS-05 `/profile/security`

Change password form (current/new/confirm), MFA status/enroll/remove with reauthentication and policy enforcement, recovery code regeneration, active sessions table (device summary, created/last seen, current badge), Revoke selected/other sessions. Sign out control invalidates session server-side. Security changes generate audit event and notification.

### 5.2 Sales activity, prospects and leads

#### SA-01 `/sales/activities`

KPI cards: activities today, completed calls/visits, new contacts, activity target attainment. Tabs All, Calls, Visits, Emails, Meetings, Other. Filters date, activity type, outcome, salesperson, source, linked record. Columns Activity ID, occurred at, type, subject, related customer/prospect/lead, salesperson, outcome, next follow-up, status. Actions New activity, View, Edit (authorized), Void with reason, Export. No direct delete of audited activity.

#### SA-02 `/sales/activities/new`

Fields: activity type (call/visit/email/message/meeting/observation/other), subject (required), related entity picker (one required: prospect, lead, customer, quote, invoice, project or renewal), occurred datetime, owner default current user, outcome enum (contacted/no answer/interested/not interested/next step/other), notes, optional duration minutes, attachments, Create follow-up toggle. When toggled show due date/time, type, assignee and priority. Save and Save & New; activity and optional task saved in one transaction. Future planned contacts belong in follow-ups; backdated activity requires configured permission/validation.

#### SA-03 `/sales/activities/:id`

Header activity ID/type/status, owner/date; Details (subject, related record, outcome, duration, notes); Follow-up link; attachments; timeline. Edit drawer repeats create fields with version; Void dialog requires reason, preserves record, removes from eligible activity counts; Recreate follow-up action only when authorized and not a duplicate.

#### SA-04 `/sales/prospects`

Summary New, Contacted, Qualified, Disqualified; source tabs All, Observation, Referral, Contact. Filters owner/team, source, industry, location, date, status, next contact due. Columns prospect ID, person/company, source, phone/email (masked by grant), owner, status, last activity, next follow-up, created. Actions New prospect, open, assign, log activity, schedule follow-up, convert to lead, disqualify/archive, import (via customer import or future dedicated import only if enabled). Duplicate warnings on creation, not blanket uniqueness of name.

#### SA-05 `/sales/prospects/new`

Form sections:
- Identity: company/person name (required at least one), contact name, title, phone, email, website, business address, city, industry.
- Acquisition: source required (observation/referral/contact/other configurable); observation details or referral name/link (conditional), contact source/channel and date, campaign optional.
- Qualification: interested product(s), estimated budget optional, expected need date, notes, priority, assigned salesperson (defaults current user), branch inherited from selected scope.
- Next action: create follow-up checkbox, due datetime and type; optional attachments.
- Duplicate panel searches normalized email/phone/name within authorized scope; choose existing prospect/customer or continue with reason if allowed. Save creates status `new` and audit event; Save & New; Cancel.

#### SA-06 `/sales/prospects/:id`

Header prospect ID/name/status, source, owner, next action; buttons Log activity, Add follow-up, Qualify/Convert, Disqualify, Reassign, Edit, Archive as allowed. Overview fields from create form; contact methods; duplicate warning; tabs Activity, Follow-ups, Linked leads, Documents, Timeline. Convert dialog: confirm customer/account association (select existing or create minimal account), opportunity title, interested items, estimated amount, expected close date, owner, qualification notes. Transaction creates lead and links existing history, marks prospect converted. Do not duplicate source/contact data unnecessarily. Disqualify requires reason (no fit/no response/duplicate/other) and note for other; open tasks resolve or reassign explicitly. Edit drawer uses original fields; converted source attribution locked except audited correction.

#### SA-07 `/sales/leads`

KPIs Open leads, pipeline value, weighted pipeline, won/lost period. Filters stage/status, owner/team, source, expected close date, amount range, product, priority, overdue follow-up. Columns Lead ID, opportunity, customer/prospect, stage, owner, estimated value, probability, expected close, last activity, next task. Actions New lead, View, Edit, Change stage, Reassign, Log activity, Create quote, Mark lost. Bulk reassign only permitted open records; export.

#### SA-08 `/sales/leads/new`

Fields: customer/account or existing prospect picker (required one), opportunity name, source (inherit where applicable), primary contact, products/services, problem/requirements, estimated amount/currency, stage default qualified, probability from configured stage (override permission and reason), expected close date, priority, owner/branch, competitor optional, next follow-up optional. New-account shortcut only if authorized. Save checks duplicates and permissions. No orphan lead; if sourced from prospect, conversion uses same transaction rules.

#### SA-09 `/sales/leads/:id`

Header ID/name, stage badge, owner, customer link; stage progress bar with history, estimated amount/probability/expected close/next action. Tabs Overview (requirements, contacts, source, value), Activities, Follow-ups, Quotes, Orders, Documents, Timeline. Actions Edit, Log activity, Schedule follow-up, Create quote (prefilled), Change stage, Reassign, Mark lost, Reopen lost (manager permission and reason). Mark lost dialog reason, competitor, note; cancel/resolve pending sales tasks with explicit selection. Won transition requires confirmed order; do not allow manual fake won metrics. Multiple quotes may exist, only one accepted active quote/order per lead by default. Subsequent distinct sale uses new lead.

#### SA-10 `/sales/pipeline`

Kanban columns configured stages (qualified, discovery, proposal, negotiation, won, lost); each heading shows count and amount; cards show lead ID, customer, value, owner, probability, expected close, overdue marker, quick menu. Scope/owner/source/date filters, search, table-view toggle. Drag/drop or keyboard `Move to stage` opens confirmation if required. Won/lost use server transition rules; on failure revert UI and show reason. Paginate per column; no unbounded board queries. Weighted total is sum of open values × probabilities, not revenue.

### 5.3 Follow-up center

#### FU-01 `/followups`

KPI cards Due today, Overdue, Upcoming, Completed on time. Tabs My tasks, Assigned by me, Team (if granted), All accessible; subfilters Prospect, Lead, Quote, Payment, Project, Renewal. Search subject/linked ID; status, priority, assignee, due date, type filters. Columns task ID, subject, related type/record, assignee, due datetime, priority, status, last action. Buttons New, Calendar, Export; row actions Complete, Reschedule, Reassign, Cancel, Open record. Bulk reassign/complete only where outcome requirements met. Overdue is calculated from open status and due time.

#### FU-02 `/followups/new`

Fields: subject, related type and record ID (exactly one required), follow-up type (call/email/message/visit/meeting/payment reminder/renewal reminder/other), assignee, due date/time, priority, instructions, optional reminder offset/channel, recurrence only for explicitly configured tasks. Save validates scope, active assignee, due timestamp, and linked state. Default due time from organization policy. A task is not a copied lead.

#### FU-03 `/followups/calendar`

Day/week/month toggle, today, previous/next, date picker, assignee/status/type filters, timezone label, calendar events colored by status with text labels. Click event opens detail drawer with record link and actions; click empty slot creates task with due date; drag changes due date only through reschedule confirmation. Mobile agenda view; overdue list; accessible list view alternative.

#### FU-04 `/followups/:id`

Header task ID, subject, status/priority, linked record, assignee, due and reminder. Details notes, created by/date, previous due dates, completion data. Actions Complete (outcome required, notes optional, optional next follow-up), Reschedule (new due + reason), Reassign (new user + reason), Cancel (reason), Reopen (permission and reason). Completion may create activity log and next task atomically; no duplicate event on repeated click. Timeline and notification delivery status.

### 5.4 Customer database

#### CU-01 `/customers`

KPIs active customers, new customers period, active contracts, customers with balance (authorized). Filters type, status, branch, owner, industry, product, renewal due, outstanding balance if permitted. Columns customer ID, company/person, primary contact, phone/email (permission), owner, active contracts, balance (permission), last activity, status. Actions New, View, Edit, Assign, Merge duplicates, Archive, Import, Export. Merge preview identifies affected leads/quotes/invoices/projects/contracts and requires elevated permission; never rewrite issued document snapshots.

#### CU-02 `/customers/new`

Sections: customer type (individual/business), legal/display name, registration/tax ID optional, industry, website; contacts (name, role, email, phone, primary flag, add/remove); billing and service addresses (country, street, city, postal code; copy billing to service checkbox); owner/branch, acquisition source, preferred contact method, communication consent flags where relevant, notes/tags. Optional default payment terms and price list subject to policy. Save after duplicate check. At least display name and required branch/owner; tax ID is not universally required. Avoid collecting unnecessary personal data.

#### CU-03 `/customers/:id`

Header name/customer number, status, owner, key contact; action menu Edit, Add contact, New lead, New quote, Log activity, Add follow-up, Assign, Archive/Merge by permission. Summary cards: booked sales, collected, balance, active projects/contracts (scope filtered). Tabs:
- Overview: identity, addresses, owner, source, tags, payment terms and contact preferences.
- Contacts: name/role/email/phone/primary, add/edit/deactivate and set primary.
- Sales: leads, quotes, orders lists with IDs/status/value and links.
- Billing: invoices, payments, credits and balance statement; finance permission required.
- Products & packages: purchased items, negotiated price snapshots and active entitlements; propose custom package/price override via catalog workflow.
- Projects: project ID, status, owner, deadline, delivery link.
- Contracts & renewals: service period, next due, cycle, status, renewal links.
- Activities & follow-ups: chronological record links and actions.
- Documents, Notes, Timeline: shared panels. Display customer contact changes independently of historical quote/invoice snapshots.

#### CU-04 `/customers/import`

Stepper Upload → Map columns → Validate → Review → Import result. CSV template download; upload permitted size; mapping selects customer fields; duplicate strategy skip or update permitted non-sensitive fields (default skip), preview rows, errors/warnings with row number, confirm count; async job with progress; downloadable error CSV. Validate scope/owner IDs, deduplicate within file, never execute spreadsheet formulas; row-level transactions and idempotent import token. No silent partial failures.

### 5.5 Products, packages and price lists

#### CAT-01 `/catalog/products`

Tabs Active/Draft/Retired; filters category, type (product/service/recurring service), currency, recurring interval; columns SKU, name, type, category, unit, list price, tax category, recurring flag, status. Cost/margin columns only with cost permission. New product, edit, duplicate draft, publish, retire, export. Retired items cannot appear in new quotes but historical snapshots stay.

#### CAT-02 `/catalog/products/new`

Fields SKU unique per organization, name, description, category, type, unit of measure, standard sale price, optional cost (permission), currency, tax code, billing interval (none/month/year/custom allowed policy), contract duration, project-required toggle, default project template optional, active status draft, attachments. Save draft; Publish after completeness checks. Recurring service requires interval/duration; non-negative prices and exact decimals.

#### CAT-03 `/catalog/products/:id`

Header SKU/name/status; Overview includes commercial fields; Price history (effective date, amount, actor), Package usage, linked project template, Documents, Timeline. Edit draft or create effective-dated price revision for published item; retire confirmation; do not retroactively change issued quotes/invoices.

#### CAT-04 `/catalog/packages`

Tabs Standard/Custom/Retired; filters customer for custom, status, product category, currency. Columns package code, name, type, customer (custom only), number of items, total/base price, effective date, status. New package, View, Duplicate, Submit for approval, Retire. Show only custom packages for accessible customer.

#### CAT-05 `/catalog/packages/new`

Fields code/name, standard or customer-specific type, customer required if custom, description, currency, effective dates, line-item grid (product picker, quantity, unit price snapshot, discount, optional recurring flag from item, line total, remove), Add item, pricing mode sum or approved fixed total, discount justification, terms, Save draft/Submit. Fixed total must be allocated across taxable lines deterministically before quote use; prohibit inconsistent currencies. Approval policy checks discount/margin if available.

#### CAT-06 `/catalog/packages/:id`

Header package/version/status, customer link for custom; read-only summary, item grid, pricing/terms, effective dates, approval panel, usage and version history. Edit draft, Revise approved package into new version, Approve/Reject (authorized), Publish, Retire. Published versions immutable; quote snapshots reference selected version.

#### CAT-07 `/catalog/price-lists`

List price-list name, currency, customer segment/optional specific customer, effective range, priority, status, item count. Create/edit drawer with name, scope, effective dates, price rows (SKU, price, unit), Save draft, Publish. Validate overlapping same-priority/effective entries; deterministic precedence customer-specific > assigned segment > default list; manager-approved quote override takes precedence only with reason. Retire and price history. No arbitrary live editing of historical sales values.

### 5.6 Quotations and sales orders

#### QT-01 `/quotes`

KPIs Draft, Awaiting approval, Sent/open value, Accepted, Expiring within configured window. Filters status, owner/team, customer, lead, issue/expiry range, value, currency. Columns quote number/version, customer, lead, owner, issue date, expiry, net total, approval status, quotation status. Actions New quote, open, edit draft, submit, duplicate as draft, send approved version, download PDF, revise, cancel. Accepted/expired quotes are read-only except valid transition actions.

#### QT-02 `/quotes/new`

Quote builder:
- Header: customer and contact picker, associated lead (required by default for new sales), owner, branch, quotation date, valid-until date, currency, price list and optional customer reference.
- Billing/service addresses prefilled from customer; edit snapshot without changing master data.
- Item grid: line number, product/package selector, description, unit, quantity, unit price, discount type (percent/fixed), discount amount, tax code/rate snapshot, net line amount, tax and total; Add product, Add package, reorder, remove. Package expands to traceable item lines. Custom item allowed only if configured and approved. Show price source and override indicator.
- Totals panel: subtotal, line discounts, order-level discount (optional, allocated to lines), net before tax, taxes grouped by code, grand total. Proposed advance amount/percentage and payment terms; advance is a requirement, not an actual payment. No hidden calculation.
- Additional sections: scope/deliverables, exclusions, validity, terms, internal notes (never in external document), attachments and optional project/contract indications from products.
- Buttons Save draft, Preview, Submit for approval. Quote must contain at least one valid line, expiry not before issue, consistent currency, quantity positive and valid discount. Server recalculates all amounts; client preview not authoritative. Pricing exception triggers approval; never bypass by direct API.

#### QT-03 `/quotes/:id`

Header quote ID/version, customer and lead links, owner, approval and lifecycle badges; action bar Edit draft, Submit, Approve/Reject, Send, Mark accepted/rejected, Revise, Cancel, Preview/PDF. Summary amount, validity, required advance and status. Tabs Details (items, totals and terms), Versions (version, date, status and compare changes), Approvals, Communications (recipient, template, delivery result), Documents, Timeline. Send dialog selects verified contact, editable subject/body, preview, optional cc; explicit confirmation; log sent version. Acceptance dialog records date, accepted by, evidence/reference and terms; requires active approved unexpired version or explicit expiry exception approval. Atomically creates one order and closes lead won once confirmed. Rejection requires reason, does not necessarily mark lead lost. Revision creates new draft/version; supersedes old version when new version becomes active; prevent simultaneous accepted versions. Cancel invalidates open versions with reason.

#### QT-04 `/quotes/:id/edit`

Same quote builder as QT-02, prepopulated with draft data and version token; header status, breadcrumb, Save changes, Preview, Submit. Non-draft edit returns read-only with Revise action. Conflict shows reload/compare and preserves unsaved input. Approved terms cannot be edited in place.

#### QT-05 `/quotes/:id/preview`

A4 printable preview with company logo/legal info, quote number/version/date/expiry, customer details, item descriptions/quantities/prices/discount/tax totals, payment terms, scope and signature/acceptance area, page numbers. Draft watermark for unapproved draft; no internal notes/costs. Back, Print, Download PDF; issued documents use stored snapshot. Authenticated internal preview only, no public unauthenticated link.

#### OR-01 `/orders`

KPIs Confirmed orders, awaiting invoice, awaiting handover, cancelled. Filters customer, owner, branch, status, confirmed date, fulfillment/billing status. Columns order number, quote/version, customer, total, confirmed date, salesperson, billing progress, fulfillment status. Open, Issue invoice (permission), Handover, Cancel (subject to downstream dependencies), Export. No direct creation of unsupported order unless approved manual sale workflow is explicitly enabled.

#### OR-02 `/orders/:id`

Header number/status/customer/quote, owner; summary order total, invoiced amount, unbilled amount, posted collections (attributed), project/contract counts. Tabs Items & commercial terms, Billing (invoice links and remaining billable lines), Handover (checklist and assignees), Projects, Contracts, Timeline. Actions Generate invoice from billable lines, Handover to back office, Create project or contract from eligible lines, Cancel with reason and dependency review. An order may have multiple invoices; prevent billing more than ordered quantity or amount without approved change order. Handover captures scope, responsible user, required dates and documents; creates missing project/contract records idempotently. Do not silently cancel issued invoices.

### 5.7 Invoices, payment collection and credit notes

#### BI-01 `/invoices`

KPIs Net invoiced, posted collections, outstanding and overdue (as-of date and currency shown). Tabs Draft, Issued, Partially paid, Paid, Overdue, Void. Filters customer, invoice date, due date, salesperson/branch, status, balance range, currency. Columns invoice number, customer, related order/renewal, issue date, due date, gross amount, applied credits, applied payments, outstanding, document and settlement statuses. New invoice, Open, Preview/PDF, Issue draft, Record payment, Send reminder, Export. Overdue is derived, not independently edited.

#### BI-02 `/invoices/new`

Source selector: confirmed order or eligible renewal (required by default); select unbilled lines and quantities/amounts; customer/billing address/tax snapshot, invoice date, due date, payment terms, currency, customer PO/reference, line descriptions/prices/discount/tax, notes, totals. If advance invoicing enabled, select advance billing schedule and prevent double-billing advance in final invoice. Save draft, Preview, Issue (finance permission and approval if required). Issue allocates unique sequential document number atomically and locks financial snapshot. Check remaining billable amount under transaction lock. Manual non-order invoices are disabled unless separately approved policy exists.

#### BI-03 `/invoices/:id`

Header invoice number, document status, payment status, customer and source links. Summary gross, credited, paid, outstanding, due date, overdue days. Tabs Details (immutable issued items/terms), Payments (payment number/date/method/allocated amount/status), Credit notes, Follow-ups, Documents, Timeline. Buttons Edit draft, Issue, Record payment, Send invoice, Download/Print, Create credit note, Void (policy), Create follow-up. Issued edits require correction workflow; void allowed only with no effective allocations/credits or after required reversals under policy. No hard delete. Payment progress bar uses applied posted amount over collectible amount, not proposed advance. Payment follow-up defaults linked invoice and outstanding balance; do not send after settled.

#### BI-04 `/invoices/:id/preview`

A4 invoice: company legal/registration/tax details as configured, unique invoice number, issue/due date, customer billing/tax details, item table, tax breakdown, discounts, total, payment instructions, terms, reference and page numbers. Show draft/void watermark when applicable. Optional current balance summary clearly marked as live, separate from immutable invoice PDF. Back, Download, Print. No sensitive internal notes.

#### BI-05 `/payments`

KPIs Recorded unposted, posted period, unapplied credit and reversed amounts. Tabs All, Pending posting, Posted, Reconciled, Reversed. Filters date, customer, method, reference, currency, branch, status, entered by. Columns receipt/payment ID, customer, received date, method, external reference, total, allocated, unapplied, status, reconciliation status. New payment, Open, Post (finance), Reconcile, Reverse, Export. Avoid treating pending cheque/transfer as confirmed cash.

#### BI-06 `/payments/new`

Fields customer, received date/time, amount > 0, currency, payment method (cash/bank transfer/card/cheque/other), external transaction/reference (required where policy), receiving account (configured), notes, evidence attachment. Allocation grid: eligible issued invoices for same customer/currency, current balance, allocated amount, add/remove row, Auto allocate oldest due (explicit click), unapplied remainder. Prefill invoice from originating link; allow partial payment, advances as unapplied customer credit only when permitted. Save recorded, Post immediately only with permission/approval. Server locks affected invoices, rejects over-allocation, duplicate reference risk, and inconsistent customer/currency. Receipt number assigned at post. No card PAN/CVV storage or payment gateway simulation.

#### BI-07 `/payments/:id`

Header receipt number or draft ID, status, customer, amount, received date; allocated and unapplied totals; Details, Allocations, Evidence, Reconciliation history, Timeline. Actions Edit unposted, Post, Apply unapplied balance, Print receipt, Reconcile, Reverse. Reconcile captures bank statement reference/date and actor. Reverse requires reason, approval if configured, and compensating event reversing allocations and cash effect atomically; do not delete original receipt. Refund, if enabled, is separately authorized and linked to credit/payment; no imaginary refund processor. Receipt print includes amount, method, date, customer, allocated invoices and reference, no bank secrets.

#### BI-08 `/collections`

Collection workbench with as-of date, aging buckets current/1–30/31–60/61–90/90+, outstanding totals by currency, overdue customers and assigned collection tasks. Filters owner, branch, customer, aging bucket, amount, next contact. Table customer/invoice, due date, overdue days, outstanding, last contact, promised payment date, collector, next task. Actions Open invoice, Record payment, Log collection contact, Schedule reminder, Record promise (date, amount, notes; not a payment), Export aging statement. As-of amounts calculated from effective dated financial events, not today's balance copied backward. Batch reminders require review of recipients, consent/policy and final confirmation; suppress duplicate or settled invoices.

#### BI-09 `/credit-notes`

KPIs Draft, issued amount, applied credits. Filters customer/invoice, date/status/reason/currency. Columns credit number, linked invoice, customer, issue date, amount, reason, status. New, Open, Issue approved draft, Download, Export. Credit reduces invoice collectible balance and is not automatically a cash refund.

#### BI-10 `/credit-notes/new`

Original issued invoice picker, reason code and notes, credit date, eligible line/quantity or amount selection, original tax/discount snapshot, subtotal/tax/total, disposition of any excess posted payment (move to unapplied customer credit or separately approved refund), approval evidence. Validate remaining creditable line amount; server calculates; Save draft/Submit/Issue based on grants. Prevent credits above original eligible amount and handle existing payments consistently in same transaction.

#### BI-11 `/credit-notes/:id`

Header credit number/status/customer/invoice, amount; items/tax breakdown, reason, approval and accounting impact, timeline, documents. Actions edit draft, submit, approve/reject, issue, print/download, reverse only by authorized compensating correction policy. Original and correction both remain visible. Show adjusted invoice outstanding and any unapplied credit created.

### 5.8 Project delivery and back office

#### PJ-01 `/projects`

KPIs pending, in progress, overdue, awaiting acceptance, completed in period. Tabs Pending, Active, On hold, Delivered, Closed, Cancelled. Filters customer, order, project officer/team, type, priority, due date/status. Columns project ID, name, customer, source order, owner, progress %, start/due date, next milestone, status, delay indicator. New (from eligible source), Open, Assign, Board, Export. Progress is derived from weighted completed milestones when weights configured, otherwise completed tasks ratio with explicit label.

#### PJ-02 `/projects/new`

Source order and eligible line(s), customer inherited, project title/type, description and scope, template (optional), owner/team, planned start/due date, priority, acceptance criteria, milestones with title/due date/weight, initial tasks, required attachments. Save pending; source line uniqueness prevents duplicate project unless split delivery explicitly supported. Handover from sales may precreate draft/pending project. Manual project requires elevated policy and linked customer.

#### PJ-03 `/projects/:id`

Header project ID/name/status, customer/order, owner, start/due date; progress and blockers. Tabs:
- Overview: scope snapshot, acceptance criteria, handover checklist, dates, team, priority and notes.
- Milestones: title, owner, start/due, weight, status, completion evidence; add/edit before lock, complete or reopen with reason.
- Tasks: title, assignee, priority, due, status, dependency; Add task, assign, update, complete, reopen. Project tasks are distinct from sales follow-ups; optional linked follow-up for customer contact.
- Deliverables: file/reference, version, submitted by/date, approval state; upload/submit/reject.
- Customer communication: linked activities/follow-ups and acceptance evidence.
- Contract: eligible service lines, related contracts and activation trigger, if applicable.
- Documents, Comments, Timeline.
Actions Assign, Start, Hold/Resume with reason, Submit delivery, Record acceptance (customer name/date/evidence), Close, Cancel with reason. Closing requires mandatory tasks/milestones and acceptance or approved exception; financial clearance only if configured. Reopening records reason and preserves completed history. No automatic invoice settlement on delivery.

#### PJ-04 `/projects/board`

Kanban Pending, Active, On hold, Awaiting acceptance, Closed; column counts, project cards ID/customer/owner/due/progress, overdue marker; filters team/customer/date/priority, search; move via drag or keyboard menu with same transitions as detail. Cancelled visible by filter, not draggable into closed. Accessible table alternative.

### 5.9 Service contracts and renewal management

#### RN-01 `/contracts`

KPIs active contracts, recurring contract value by billing interval/currency, expiring within configured horizon, lapsed. Filters customer, product, owner, start/end date, billing interval, status, auto-renew flag. Columns contract number, customer, product/package, service start/end, current cycle, next renewal due, renewal amount, owner, status. Open, Generate renewal if due (authorized), Export. Contract value is not recognized revenue.

#### RN-02 `/contracts/:id`

Header contract ID/status/customer/source order or project; current term dates, current cycle, renewal price, next due and owner. Tabs Terms (items, interval, payment and activation rules, auto-renew flag, cancellation notice, price basis), Periods (cycle/year, start/end, status, price snapshot), Renewals, Invoices, Documents, Timeline. Actions Activate pending contract (requires defined trigger), Amend future terms with effective date and approval, Generate renewal, Assign, Suspend/Resume, Cancel (effective date/reason and notification). New contracts originate from eligible order/project lines; no duplicate for same entitlement. Auto-renew flag may create next renewal obligation, not charge automatically. Contract amendments do not overwrite previous periods.

#### RN-03 `/renewals`

KPIs due this month, overdue, renewed amount, expected renewal pipeline and retention rate (defined cohort). Tabs Upcoming, Due, Overdue, Quoted, Awaiting payment/activation, Renewed, Declined/Lapsed. Filters cycle year (1,2,3+), due dates, owner/branch, customer/product/status, currency. Columns renewal ID, customer, contract, cycle, due date, proposed amount, payment progress, owner, status, next follow-up. Actions Open, Generate due renewals (job), Create quote, Send reminder, Assign, Export. Reminder schedule configurable (example 30/14/7/0 days, not a fixed business policy).

#### RN-04 `/renewals/calendar`

Month/week/agenda, today/nav, customer/product/owner/status filters, due date events with cycle, amount (authorized), state and link. Click opens renewal detail. Do not drag contract due dates arbitrarily; changes go through effective-dated amendment. Separate reminder tasks can be rescheduled via follow-up calendar.

#### RN-05 `/renewals/:id`

Header renewal ID/cycle/status/customer/contract, due date, current and next service periods, owner. Summary proposed price, accepted price, invoice/collection state, days to due. Tabs Terms & items, Quotes/approval, Billing, Activities & follow-ups, Documents, Timeline. Actions Log contact, Add follow-up, Propose revised terms, Create renewal quote, Record acceptance, Generate invoice, Activate next period, Mark declined/lapsed with reason, Reopen if eligible. Accepted terms frozen; activation depends on contract policy (e.g. accepted plus full posted payment or authorized credit terms). Atomically creates next period, marks renewal renewed, advances next due and schedules subsequent cycle once. Prevent overlapping periods and duplicate cycle number. Grace periods and leap-day rules configured; date calculations preserve anniversary policy. First-year/second-year/third-year+ label is explicit cycle index; default cycle 1 is first renewal after initial service period, not original purchase year. Confirm with business owner before deployment.

### 5.10 Commission management

#### CM-01 `/commissions`

KPIs estimated (not payable), eligible, approved, pending payout, paid, adjustments. Salesperson sees own only; finance/manager see allowed scope. Filters period, salesperson/team, source sale/renewal, status, rule version, currency. Columns commission ID, beneficiary, source order/payment, basis amount, rule/rate, calculated amount, adjustments, net, status, payout batch. Actions Calculate/recalculate draft, Open, Submit/Approve, Export; no direct manual edit of posted/approved amount. Estimated commission clearly separated from earnings.

#### CM-02 `/commissions/:id`

Header ID/status/employee/source, net amount; Breakdown: qualifying event, policy version, product/line, net basis, rate or tier, split percentage, amount, excluded taxes/discounts/credits, rounding; adjustment table and links to reversal source. Tabs Calculation, Approvals, Payout, Timeline. Actions Recalculate draft (idempotent), Submit, Approve/Reject, Create adjustment with reason/evidence, Add approved entry to payout batch. Paid entries immutable; later credit/refund creates negative adjustment subject to policy. Salesperson cannot change own rule or approve own earning.

#### CM-03 `/commissions/payouts`

List batch ID, pay period, currency, employee count, amount, status, created/approved/paid dates. Create payout batch drawer selects eligible approved entries, date range/currency and beneficiaries; preview totals per employee, exclude flagged entries, confirm. Actions Open, Submit/Approve, Export bank/payroll summary (sensitive permission), Mark paid with evidence. No real bank transfer unless integrated separately.

#### CM-04 `/commissions/payouts/:id`

Header batch ID/status, amount/currency, pay period. Tabs Employees (employee, gross commissions, adjustments, net), Entries (source and commission IDs), Approvals, Payment evidence, Timeline. Buttons Remove entries while draft, Submit, Approve/Reject, Record payout date/reference/evidence, Cancel draft. Lock entries against double allocation to batches; payment confirmation moves batch and entries paid in one transaction. Partial payout support only if separate allocation model implemented; default batch paid atomically. Negative net requires manual approved carry-forward policy; do not generate negative bank transfer.

### 5.11 Sales performance and employee evaluation

#### PF-01 `/performance`

Period presets daily/weekly/monthly/quarterly/annual/custom; branch/team/user filters restricted by grants; tabs Overview, Sales results, Activities, Collections, Renewals, Employee evaluation. KPI cards actual vs target, achievement %, won revenue, win rate, activity counts, on-time follow-ups, posted collection amount, retention. Charts sales vs target by time bucket, salesperson leaderboard, product-wise sales volume, activity outcome breakdown, pipeline forecast, target gaps. Table salesperson, assigned target, actual, attainment, qualified leads, won leads, follow-up completion, score. Each metric drilldown opens matching report. Show formula/period and denominator; no comparison of different currencies without configured conversion data.

#### PF-02 `/performance/targets`

Tabs Active, Upcoming, Completed, Draft; filters period type, date, team/user, metric, status. Columns target ID, metric, assignee/scope, start/end, target quantity/amount, actual, attainment %, status, version. New target, View, Edit draft, Publish/Lock, Copy to next period, Export. Avoid double counting organization and individual targets: aggregate only one selected hierarchy level.

#### PF-03 `/performance/targets/new`

Fields target name, assignee type (individual/team/branch), entity picker, metric (net booked sales, sales quantity, qualified leads, prospect activities, completed follow-ups, collections, renewals or configured measure), period type, start/end dates, target amount/quantity and unit, currency where monetary, optional product/category restriction, notes. Optional distribution grid for daily/weekly targets from monthly amount (manual or proportional to workdays, with rounding residue allocated deterministically); preview sum. Save draft/Publish. Validate positive target, scope, overlap and exact period boundaries. Zero target policy must be explicit; no divide-by-zero.

#### PF-04 `/performance/targets/:id`

Header target ID/name/status, period, assignee, actual/target/attainment, progress trend, breakdown by date/product where relevant, linked actual records and formula tooltip. Actions Edit draft, Publish, Amend active target with effective version/reason (approval), Lock completed period, Copy target. Historical evaluation uses locked target version, not current amended value. Timeline.

#### PF-05 `/performance/employees/:id`

Header employee name/team/status and period; authorized profile summary only. KPI cards assigned targets, attainment, lead conversion, activities, follow-up completion, collections, retention and commission only if permitted. Tabs Sales, Activities, Follow-ups, Collections, Renewals, Targets, Evaluations; each lists source records and charts. Manager actions assign target, create evaluation, add coaching note with visibility label. Employee sees own allowed records, not confidential manager-only notes if policy.

#### PF-06 `/performance/evaluations/:id`

Header employee, evaluation period, version/status, evaluator. Scorecard grid metric, source actual, target/benchmark, normalized score, weight, weighted contribution, source drilldown. Suggested adjustable weights: sales achievement 35%, lead conversion 15%, prospecting 10%, follow-up completion 15%, collections 15%, retention 10%; total 100%. These are not confirmed company policy. Missing denominator shows N/A; apply configured reweight or mark incomplete, never invent 100%. System score and manual adjustment separate, with reason, limits and approver. Comments, strengths, improvement actions, review meeting date, Publish, Acknowledge by employee, Request review, Lock. Published versions immutable; revision creates new version. Employee acknowledgment does not automatically mean agreement.

### 5.12 Reports, approvals and administration

#### RP-01 `/reports`

Report catalogue cards grouped Sales, Financial, Customers, Projects, Renewals, Commissions, Performance, Activity and Audit (if granted). Each card title, metric scope, description, Open report. Favorites/recent reports optional, authorized only. Global date presets and selected branch context passed to chosen report. Exports link and no privileged data in previews for unauthorized users.

#### RP-02 `/reports/:type`

Whitelist `type` to report registry; unknown type returns 404. Common header report name, period/as-of date, timezone/currency, scope, formula info, Run, Export. Filters relevant to report, KPI totals, chart and drilldown table, grouping selector, comparison toggle where meaningful, column picker, pagination, data freshness timestamp. Registry defines columns and totals:

| Report type | Required grouping / columns |
|---|---|
| sales-summary | period, owner, product; orders, quantity, net booked, cancellations, currency |
| sales-funnel | prospect/lead cohort, qualified, quoted, won, lost, conversion |
| lead-loss | lost reason, owner, source, count, estimated value |
| activity | employee, type, outcome, completed count, date |
| followup-compliance | assignee, due, completed, completed on time, overdue |
| invoice-summary | issue date, customer, invoice, net/tax/gross, credit, balance |
| payment-collections | posted date, method, receipt, customer, posted/allocated/unapplied/reversed |
| receivable-aging | as-of, customer, invoice, due, balance, aging bucket |
| customer-history | customer, order, invoice, project, contract and chronological event |
| product-performance | SKU, units, booked value, discounts; margin only if granted and available |
| projects | project, owner, milestone, planned/actual due, status, overdue |
| renewal-performance | contract cohort, due cycle, eligible count, renewed, declined, amount |
| commission | beneficiary, qualifying source, basis, rule, earned, adjusted, paid |
| target-achievement | employee/team, metric, period, target, actual, attainment |
| employee-evaluation | employee, period, weighted score, status, policy version |
| audit-events | timestamp, actor, action, entity, outcome, safe metadata |

Reports must use consistent backend metric definitions and honor as-of/date semantics. CSV/XLSX export sanitizes formula-like text. PDF exports include filters and generated timestamp. No report silently mixes gross and net values.

#### RP-03 `/reports/exports`

List export job ID, report, filters summary, format, requested time, progress/status, expiry, requester (authorized). Actions Download ready, Retry failed, Cancel queued, Delete expired artifact where allowed. Signed short-lived links, recheck permission on download, purge after retention; no public file URL. Failed jobs expose safe error and support ID.

#### AP-01 `/approvals`

Tabs My pending decisions, My requests, Approved, Rejected; filters domain (quote discount, package, price override, payment reversal, credit note, commission, target/policy exception), priority, requester, date, status. Columns request ID, type, related record, requester, requested date, assigned approver, reason summary, status. Open, Reassign/escalate if granted. No blind bulk financial approval by default.

#### AP-02 `/approvals/:id`

Header approval ID/type/status, record link and requester. Show requested change vs existing data, policy version/threshold triggered, financial impact, evidence, step history, comments. Approve/Reject with required notes where configured; reauthenticate for sensitive actions if policy. On approval check record version/hash has not changed and approver scope remains valid; if changed invalidate and require new request. Approval authorizes exactly the submitted snapshot; final issue/post transition remains separately permissioned. Requester cannot self-approve by default. Timeline.

#### AD-01 `/admin/users`

KPIs active/invited/disabled; filters role/team/branch/status; columns name, email, staff code, roles, team, branch, MFA status, last sign in, status. Invite user, View/Edit, Resend invite, Deactivate, Reactivate, Revoke sessions, Export limited list. Never display password or recovery codes.

#### AD-02 `/admin/users/new`

Fields name, email, employee code, phone optional, branch/team, scoped role assignments, manager, start date, MFA requirement (cannot weaken global policy), invitation expiry policy. Invite sends activation link via queue; no admin-created shared password. Validate unique normalized email/staff code, grant scope and active team. Save as invitation; show delivery status and resend action.

#### AD-03 `/admin/users/:id`

Header staff name/ID/status, roles/scope; tabs Profile, Role assignments, Teams, Sessions (safe device data), Activity summary, Audit. Actions Edit profile, Assign/revoke scoped role, Move team (effective date), Reset MFA through secure verified process, Revoke sessions, Disable/Enable, Resend invite. Deactivation dialog previews owned open records and requires reassignment plan or queue; preserve historical owner IDs. Prevent disabling last valid administrator.

#### AD-04 `/admin/roles`

List role name, description, system/custom, permission count, user count, active status. New role drawer name/description, base template optional; Duplicate, Open, Archive unused custom role. Built-in safety role cannot be removed. No arbitrary permission keys outside registry.

#### AD-05 `/admin/roles/:id`

Permission matrix rows domain/action, columns permitted scopes; search, group expand, Select group (only grantable), role description, affected users preview, Save and confirm. Show sensitive permissions warning; audit old/new grants, invalidate relevant authorization cache/session as needed. Read-only protected system role or controlled modification policy.

#### AD-06 `/admin/teams`

Team tree/list: name/code, branch, manager, active members, status; New/Edit drawer name, branch, manager, members, effective date; Assign members, Archive with reassignment. Prevent manager hierarchy cycles and cross-branch invalid grants. Historical team snapshots kept for performance attribution.

#### AD-07 `/admin/branches`

Branch list code/name/address, business timezone override optional, manager, status. Create/Edit drawer code, name, address, contact, numbering prefix, active flag; Archive if no unmanaged dependencies. Branch switching changes UI scope, not permissions. Organization currency defaults remain unless multi-currency enabled.

#### AD-08 `/admin/settings`

Tabbed forms with explicit Save per tab:
- Organization: legal/display name, logo, address, registration/tax identifiers (optional per business), support details.
- Localization: default currency LKR, timezone Asia/Colombo, date/number format, locale, fiscal year start, workweek and holidays.
- Documents: quote/invoice/order/receipt/credit prefixes and numbering scheme (no reset that creates duplicates), default payment terms and validity days, company footer, PDF branding.
- Sales: stage labels/probability, loss reasons, source categories (observation/referral/contact retained), activity types, required prospect fields, discount limits.
- Billing: tax code management with effective dates, rounding policy, payment methods/accounts, credit terms, advance billing policy.
- Operations: project template defaults, contract activation, renewal interval/grace/reminders, escalation times.
- Notifications: event/channel toggles, reminder offsets, quiet hours, sender identity.
- Security: MFA enforcement, session expiry, password/reset policy (provider supported), export limits and retention. Credentials stored in secret manager, not editable plaintext.
Validate configurations, preview impact, audit changes; apply effective dates where historical values must remain stable.

#### AD-09 `/admin/policies`

Tabs Approval rules, Commission rules, Evaluation rules, Renewal rules, Data retention. Versioned policy cards/table with name, scope, priority, effective dates, state. Create/Edit draft drawer; rule builder with permitted conditions (product/category, role, branch, amount/discount, payment event, cycle), action/approver/rate/weight, test against sample input, Validate, Submit, Publish, Retire. Commission rules support fixed or percentage, qualifying event, basis, splits, caps, renewal-specific rates and clawback behavior; evaluation rules validate weights sum 100; precedence deterministic, reject ambiguous overlaps. Store immutable policy version referenced by calculation. No arbitrary executable code from user fields.

#### AD-10 `/admin/templates`

Template list event/type, name, language, version, status. Tabs Document templates, Email messages, Project checklist. Editor: subject/body or layout fields with allowed merge tokens, sample preview using fictional data, test send to authorized configured test address, Save draft, Publish, Retire. Escape merge values; disallow arbitrary scripts and external unsafe assets. Project template editor has milestone/task rows, relative due offsets, required deliverables and weights. Template edits do not alter generated historical documents.

#### AD-11 `/admin/audit`

Read-only audit log with filters time, actor, action, module, entity ID, outcome, request ID. Columns UTC/local timestamp, actor, role/scope, action, entity reference, outcome, request ID. Detail drawer safe before/after field diff, reason, related events, IP/device summary only where lawful/authorized. Export restricted. No edit/delete buttons; secrets and password data never logged; retention governed by policy and applicable obligations.

#### AD-12 `/admin/jobs`

Queue dashboard counts queued/running/failed/completed; filters job type, status, date, attempt. Columns ID, event type, related record (safe), scheduled time, attempts, status, last error code. Detail safe metadata, next retry, execution history. Retry failed with permission/idempotency, cancel queued where safe, dead-letter resolution notes. Never rerun a posted financial mutation blindly. No raw secret payload visibility.

#### AD-13 `/admin/system`

Operational overview: service health, database connectivity, queue lag, last successful backup/restore drill date, storage usage, deployment version and environment. Buttons Refresh, Request backup/restore drill (authorized operations workflow only), Download sanitized diagnostics. Never expose DB credentials, internal private endpoints or full stack traces. Restore is external controlled runbook requiring confirmation and impact review, not one-click destructive UI. Show unknown if monitoring unavailable.

#### ERR-01 `/403`, ERR-02 `/404`, ERR-03 `/500`

403: access denied, safe explanation, Back to dashboard, optional support request ID. 404: not found or inaccessible (use non-disclosing response for cross-scope records), search/dashboard links. 500: error, request ID, Retry, dashboard link; no stack or secrets. Authentication routes remain usable when business data fails. Loading and offline states preserve safe UI, never claim a write succeeded without confirmation.

---

## 6. Business workflows and state machines

### 6.1 End-to-end transaction flow

```mermaid
sequenceDiagram
    actor S as Salesperson
    participant CRM as CRM service
    participant Q as Quote/Order service
    participant F as Finance
    participant B as Back office
    participant R as Renewal service
    S->>CRM: Create prospect + first follow-up
    S->>CRM: Qualify and convert into lead
    S->>Q: Create quotation draft
    Q->>Q: Validate price and approval policy
    S->>Q: Send approved quote / record acceptance
    Q->>Q: Confirm unique order and mark lead won
    Q-->>F: Order ready for invoice
    F->>F: Issue invoice; post payment allocations
    Q-->>B: Sales handover
    B->>B: Complete project and record acceptance
    B->>R: Activate eligible service contract
    R->>R: Generate next due renewal once
    R-->>S: Create reminder/follow-up
    R->>F: Accepted renewal billing
    F-->>R: Effective payment / approved terms event
    R->>R: Activate next period and advance cycle
```

A sale may require neither project nor renewal, depending on product type. Project start can follow accepted order, advance, full payment or authorized credit terms as policy; delivery and payment are independent states. Sales performance derives from order/lead events; collections derive from posted payments; project status never implies payment status.

### 6.2 Canonical lifecycle transitions

| Entity | States and permitted transitions |
|---|---|
| User | invited → active; active ↔ disabled; invite can expire/reissue; disabled sessions revoked |
| Prospect | new → contacted → qualified/converted; new/contacted → disqualified; disqualified → new with authorized reason; converted terminal for this prospect |
| Lead | qualified → discovery → proposal → negotiation → won; open → lost; authorized stage rollback; lost → open with reason; won cannot reopen without order correction process |
| Follow-up | open → in_progress → completed; open/in_progress → cancelled; completed/cancelled → open only authorized; overdue computed; reschedule changes due with history |
| Quote version | draft → pending_approval → approved/rejected; approved → sent → accepted/rejected/expired; approved/sent → superseded/cancelled; rejection creates revised draft or permitted draft resubmission; accepted immutable |
| Order | confirmed → handed_over → completed; confirmed/handed_over → cancelled only after dependency resolution; billing and delivery progress separate |
| Invoice document | draft → issued → void (restricted); settlement derived unpaid/partial/paid/credit-settled; overdue derived due date and balance |
| Payment | recorded → posted → reversed; recorded → cancelled; reconciliation state separate unreconciled/reconciled; post/reverse immutable events |
| Credit note | draft → pending_approval → approved → issued; draft/rejected → cancelled; issued correction by compensating document/event |
| Project | pending → active ↔ on_hold → awaiting_acceptance → closed; awaiting_acceptance → active on rejection; nonclosed → cancelled; reopen closed only authorized |
| Contract | pending → active ↔ suspended; active/suspended → lapsed/cancelled; lapsed → active only approved reinstatement; immutable term history |
| Renewal | upcoming → due → quoted → accepted → awaiting_activation → renewed; eligible nonterminal → declined/lapsed; authorized reopen; overdue computed |
| Commission | estimated → eligible → pending_approval → approved → allocated_to_batch → paid; reject/cancel before payout; paid correction as adjustment |
| Payout batch | draft → pending_approval → approved → paid; draft/rejected → cancelled; cancellation releases entries; paid correction separate |
| Target | draft → published → locked; published amendment creates version; draft → cancelled |
| Evaluation | draft → reviewed → published → acknowledged → locked; revision new version, never overwrite published |
| Approval | pending → approved/rejected/cancelled/invalidated; multi-step pending until all required decisions; immutable decisions |

Every transition validates current status, actor grants, scope, version, required inputs, dependencies and policy. Server executes transaction, audit and outbox; rejects invalid transitions with 409 or 422. UI offers only valid actions but backend remains authority. Store timestamps/actor/reason for transitions. State labels may be localized but enum keys remain stable.

### 6.3 Important invariants

1. One canonical customer/account identity; prospects/leads link rather than duplicate. Duplicate merge is reversible only via controlled administrative workflow; keep alias mapping and audit.
2. One accepted quote/order per opportunity by default. Repeated accept request returns same order when idempotency key matches; concurrent accept prevented by unique constraint/lock.
3. Issued documents immutable; never edit unit price/tax snapshots retroactively. Corrections via credit note/reversal/versioned amendment.
4. Payment allocations cannot exceed effective posted amount or collectible invoice balance. Payment and invoice same organization/customer/currency. All sums checked transactionally.
5. Billing source quantities/amounts cannot exceed approved order/renewal amounts. Advance billing and final billing never count same amount twice.
6. Renewal cycle unique by contract and cycle index; active service periods cannot overlap for same entitlement unless specific parallel entitlement exists. Reminder generation deduplicated.
7. Commission payout entries cannot be paid twice. Rule version and source event uniquely identify calculated entries; reversal creates traceable adjustment.
8. Every record has organization/scope context; entity links enforce same organization. Branch transfer audited; historic team/owner attribution snapshotted where needed.
9. Never delete issued financial documents, audit events, paid commissions or historical performance snapshots through standard UI.
10. Time-bound operations use business timezone; financial event dates and posting timestamps distinct; reports specify which date drives them.

---

## 7. Database architecture

### 7.1 Conventions

PostgreSQL relational model. Use UUID/opaque IDs as PK; public document numbers separate. Unless explicitly not applicable, every business table includes `id`, `organization_id`, `created_at timestamptz`, `created_by`, `updated_at`, `updated_by`, `version integer` for optimistic concurrency; `branch_id` for branch-owned records; `archived_at` for archivable master records only. Immutable events omit mutable fields. Money `numeric(19,4)` or stricter currency scale with currency code, quantity `numeric(19,4)`, rate `numeric(9,6)`; use decimal library. Dates `date` for contractual periods, UTC `timestamptz` for events. No floats for money. Define FK, checks and indexes in migrations, not application-only assumptions. Encrypt sensitive fields if justified; exclude secrets from general queries.

### 7.2 Entity relationships

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ BRANCHES : contains
    ORGANIZATIONS ||--o{ USERS : employs
    BRANCHES ||--o{ TEAMS : contains
    USERS ||--o{ USER_ROLE_ASSIGNMENTS : receives
    ROLES ||--o{ USER_ROLE_ASSIGNMENTS : grants
    CUSTOMERS ||--o{ CONTACTS : has
    PROSPECTS }o--o| CUSTOMERS : converts_to
    CUSTOMERS ||--o{ LEADS : owns
    PROSPECTS o|--o{ LEADS : originates
    LEADS ||--o{ QUOTES : receives
    QUOTES ||--o{ QUOTE_VERSIONS : versioned
    QUOTE_VERSIONS ||--o{ QUOTE_ITEMS : includes
    PRODUCTS ||--o{ QUOTE_ITEMS : references
    PACKAGES ||--o{ PACKAGE_VERSIONS : versioned
    PACKAGE_VERSIONS ||--o{ PACKAGE_ITEMS : includes
    QUOTE_VERSIONS ||--o| ORDERS : accepted_as
    ORDERS ||--o{ ORDER_ITEMS : includes
    CUSTOMERS ||--o{ INVOICES : billed
    ORDERS o|--o{ INVOICES : sources
    INVOICES ||--o{ INVOICE_ITEMS : includes
    PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : allocates
    INVOICES ||--o{ PAYMENT_ALLOCATIONS : receives
    INVOICES ||--o{ CREDIT_NOTES : corrected_by
    ORDERS ||--o{ PROJECTS : delivered_as
    PROJECTS ||--o{ PROJECT_MILESTONES : contains
    PROJECTS ||--o{ PROJECT_TASKS : contains
    CUSTOMERS ||--o{ CONTRACTS : subscribes
    CONTRACTS ||--o{ CONTRACT_PERIODS : has
    CONTRACTS ||--o{ RENEWALS : renews
    RENEWALS o|--o{ INVOICES : billed_by
    USERS ||--o{ FOLLOWUPS : assigned
    USERS ||--o{ ACTIVITIES : performs
    USERS ||--o{ TARGETS : assigned_individual
    USERS ||--o{ EVALUATIONS : evaluated
    USERS ||--o{ COMMISSIONS : earns
    COMMISSIONS ||--o{ PAYOUT_BATCH_ITEMS : included
    PAYOUT_BATCHES ||--o{ PAYOUT_BATCH_ITEMS : groups
```

The ER diagram is a simplified view; the following data dictionary supplies the detailed relationship requirements. `?` nullable; `[]` denotes a relation or constrained collection, not an instruction to store arbitrary arrays. Prefer normalized join tables for many-to-many associations.

### 7.3 Identity and organization tables

| Table | Key fields beyond conventions | Constraints / purpose |
|---|---|---|
| organizations | name, legal_name, slug, base_currency, timezone, locale, status | unique slug; tenant boundary |
| branches | code, name, address_json, manager_id?, status | unique org/code |
| teams | branch_id, name, code, manager_id?, parent_team_id?, status | unique org/code; no cycles |
| users | auth_subject, normalized_email, display_name, employee_code?, phone?, status, primary_branch_id?, locale, timezone? | unique auth subject; org/email; org/staff code when present |
| team_memberships | team_id, user_id, effective_from, effective_to?, role_in_team | prevent conflicting membership if single-team policy |
| roles | name, description, is_system, status | unique org/name |
| permissions | key, domain, action, description | global static registry; unique key |
| role_permissions | role_id, permission_key, scope_type | unique role/key/scope |
| user_role_assignments | user_id, role_id, scope_type, scope_id?, effective_from, effective_to? | validated scope target; no duplicate effective grants |
| invitations | user_id, token_hash/provider_ref, expires_at, accepted_at?, revoked_at?, delivery_state | token single-use; do not store raw token |
| user_preferences | user_id, theme, locale, date_format, notification_preferences_json | one row/user |
| auth_sessions | provider_session_ref or hashed token, user_id, expires_at, last_seen_at, revoked_at? | only if auth provider requires local tracking; no raw token logs |

### 7.4 CRM, activity and follow-up tables

| Table | Key fields | Constraints / purpose |
|---|---|---|
| customers | customer_no, type, display_name, legal_name?, tax_id?, registration_no?, industry?, website?, owner_id, source_code?, status, payment_terms_id?, merged_into_id? | unique org/customer_no; searchable normalized name; merge alias |
| contacts | customer_id, name, title?, normalized_email?, normalized_phone?, is_primary, status, preferences_json | at most one active primary per customer |
| addresses | customer_id, type, country_code, street, city, postal_code?, region?, is_default | default per type; document snapshots independent |
| customer_tags | customer_id, tag_id | unique pair; tags scoped by org |
| prospects | prospect_no, name, company_name?, phone?, email?, source_code, source_details?, referral_customer_id?, owner_id, status, interest_notes?, budget?, currency?, qualified_at?, converted_customer_id?, disqualified_reason? | unique org/prospect_no; source required |
| leads | lead_no, customer_id, prospect_id?, title, owner_id, source_code, stage, estimated_amount, currency, probability, expected_close_date?, priority, requirements?, lost_reason?, won_at?, lost_at? | source and owner attribution snapshots at transitions |
| lead_products | lead_id, product_id, quantity?, estimated_price? | unique lead/product or line ID when repeats allowed |
| lead_stage_history | lead_id, from_stage?, to_stage, occurred_at, actor_id, reason?, team_snapshot_id? | append-only |
| entity_refs | ref_type, ref_id, organization_id | unique org/type/id; optional typed target registry maintained in same transaction for polymorphic links |
| activities | activity_no, entity_ref_id, owner_id, type, subject, occurred_at, outcome, duration_minutes?, notes?, status | valid linked record and scope; void reason stored event |
| followups | task_no, entity_ref_id, assignee_id, assigned_by, type, subject, due_at, priority, status, notes?, completed_at?, outcome?, completed_by?, reminder_policy_id? | index assignee/status/due_at; overdue derived |
| followup_history | followup_id, action, old_due_at?, new_due_at?, actor_id, occurred_at, reason?, outcome? | append-only; preserve original due for metrics |
| collection_promises | invoice_id, promised_amount, currency, promised_date, notes?, status, recorded_by | promise not a payment |

For polymorphic entity links, either use `entity_refs` with transactionally maintained existence and tenant checks or typed FK columns with exactly-one CHECK; never accept arbitrary unvalidated type/ID pairs. Apply same pattern to attachments, comments, notifications, audit references and approvals.

### 7.5 Catalog and sales tables

| Table | Key fields | Constraints / purpose |
|---|---|---|
| product_categories | code, name, parent_id?, status | unique org/code; no cycles |
| products | sku, name, description?, category_id, type, unit, currency, tax_code_id?, recurring_interval?, term_length?, project_required, project_template_id?, status | unique org/SKU |
| product_prices | product_id, amount, cost_amount?, currency, effective_from, effective_to?, status | no overlapping active price at same scope |
| packages | code, name, type, customer_id?, status | custom requires customer; unique code |
| package_versions | package_id, version_no, description, currency, pricing_mode, fixed_amount?, effective_from, effective_to?, terms?, status, approved_at? | unique package/version; immutable published |
| package_items | package_version_id, product_id, quantity, unit_price, discount_type?, discount_value?, line_no | positive qty; version snapshots |
| price_lists | name, currency, scope_type, customer_id?, segment_id?, priority, effective_from, effective_to?, status | reject ambiguous overlap |
| price_list_items | price_list_id, product_id, amount, unit | unique list/product/unit |
| tax_codes | code, label, status | unique org/code; no assumed rates |
| tax_rates | tax_code_id, rate, effective_from, effective_to? | no overlapping effective ranges |
| payment_terms | code, label, due_days, advance_percent?, status | version or snapshot when used |
| quotes | quote_no, lead_id?, renewal_id?, customer_id, owner_id, active_version_id?, status | exactly one sales/renewal source unless approved exception; unique quote_no |
| quote_versions | quote_id, version_no, status, issue_date, valid_until, currency, customer_snapshot_json, subtotal, discount_total, net_amount, tax_total, grand_total, advance_required, terms_snapshot_json, approved_hash? | unique version; immutable approved/issued snapshot |
| quote_items | quote_version_id, line_no, product_id?, package_version_id?, sku_snapshot, description_snapshot, unit_snapshot, quantity, unit_price, discount_amount, allocated_order_discount, net_amount, tax_code_snapshot?, tax_rate, tax_amount, line_total | unique version/line; server-calculated |
| quote_communications | quote_version_id, recipient_ref, channel, provider_message_id?, status, sent_at?, template_version_id? | redact sensitive content where possible |
| orders | order_no, quote_version_id?, lead_id?, customer_id, owner_id, currency, net_total, tax_total, grand_total, confirmed_at, status, attribution_snapshot_json | unique accepted quote version; unique active order per lead by default |
| order_items | order_id, quote_item_id?, product_id?, line_no, quantity, unit_price, net_amount, tax_amount, total, fulfillment_policy_snapshot_json | immutable commercial snapshot; billed amount computed from effective invoices |
| handovers | order_id, assignee_id, scope_snapshot, checklist_json, status, accepted_at?, accepted_by? | one active handover per order by default |

### 7.6 Billing tables

| Table | Key fields | Constraints / purpose |
|---|---|---|
| invoices | invoice_no? (draft null), customer_id, order_id?, renewal_id?, document_status, issue_date?, due_date, currency, subtotal, discount_total, net_amount, tax_total, grand_total, customer_snapshot_json, terms_snapshot_json, issued_at?, voided_at?, void_reason? | exactly one source by default; unique issued number; immutable issue snapshot |
| invoice_items | invoice_id, order_item_id?, renewal_item_id?, line_no, product_snapshot_json, quantity, unit_price, net_amount, tax_rate, tax_amount, line_total, billing_kind | source and billable limits checked under lock |
| payments | receipt_no?, customer_id, amount, currency, method_id, receiving_account_id?, external_reference?, received_at, posted_at?, effective_date?, status, recorded_by, posted_by?, reconciliation_status | unique receipt no; duplicate external reference scoped to provider/account where reliable |
| payment_allocations | payment_id, invoice_id, amount, currency, effective_at, allocation_event_id, reversed_at? | positive; same customer/currency; immutable or append-only reversal representation |
| payment_events | payment_id, type (post/allocate/unallocate/reverse/refund), signed_amount, effective_date, occurred_at, actor_id, reason?, related_event_id? | append-only; event source for as-of reporting |
| credit_notes | credit_no?, invoice_id, customer_id, currency, status, reason_code, reason, issue_date, net_amount, tax_amount, total, issued_at? | unique issued number; cannot exceed effective creditable amount |
| credit_note_items | credit_note_id, invoice_item_id, quantity?, net_amount, tax_amount, total | preserve original tax basis |
| reconciliation_records | payment_id, statement_reference, statement_date, reconciled_by, status, reason? | immutable changes/history |
| payment_methods | code, label, reference_required, status | configurable, no card secrets |
| receiving_accounts | label, masked_reference, currency, status | restrict detailed account fields |
| document_sequences | branch_id?, document_type, fiscal_period, next_number | unique scope/type/period; row lock on allocation |

For operational accounts receivable, use immutable posting/credit/allocation events and reconcile cached totals to them. This is not a full double-entry general ledger. If formal accounting is required, add audited ledger integration or balanced journals with finance sign-off rather than treating CRM totals as statutory accounts.

### 7.7 Projects, contracts and renewals

| Table | Key fields | Constraints / purpose |
|---|---|---|
| project_templates | name, version_no, checklist_json, status, effective_from | versioned published templates |
| projects | project_no, customer_id, order_id, name, type, owner_id, team_id?, priority, status, scope_snapshot, acceptance_criteria, planned_start, due_date, started_at?, delivered_at?, closed_at? | unique project_no |
| project_order_items | project_id, order_item_id, allocated_quantity? | prevent duplicate fulfillment unless split policy |
| project_milestones | project_id, title, weight?, owner_id?, due_date, status, completed_at?, evidence_ref? | validate configured weights |
| project_tasks | project_id, milestone_id?, title, assignee_id, priority, due_at?, status, completed_at? | enforce same-project milestone; dependencies acyclic |
| project_task_dependencies | task_id, depends_on_task_id | unique pair; no cycles |
| deliverables | project_id, milestone_id?, attachment_id?, reference_url?, version_no, status, submitted_at?, accepted_at? | authenticated private access; safe URL handling |
| project_acceptances | project_id, accepted_by_name, accepted_date, evidence_attachment_id?, recorded_by, exception_approval_id? | append-only |
| contracts | contract_no, customer_id, order_item_id, project_id?, owner_id, status, interval_unit, interval_count, activation_policy_version_id, current_period_id?, auto_renew, cancellation_effective_date? | one per entitlement/source by default |
| contract_terms_versions | contract_id, version_no, effective_from, price_amount, currency, terms_json, notice_days, grace_days, activation_rule | immutable published version |
| contract_periods | contract_id, period_index, start_date, end_date_exclusive, status, terms_version_id, activated_at? | unique contract/index; no overlapping active periods |
| renewals | renewal_no, contract_id, cycle_index, due_date, next_start_date, next_end_date_exclusive, proposed_amount, accepted_amount?, currency, status, owner_id, accepted_at?, renewed_at?, declined_reason? | unique contract/cycle; state machine |
| renewal_items | renewal_id, product_id?, description_snapshot, quantity, unit_price, net_amount, tax_rate, tax_amount | immutable accepted snapshot |
| renewal_reminders | renewal_id, offset_days, channel, scheduled_at, sent_at?, status, idempotency_key | unique idempotency key; suppress terminal renewal |

### 7.8 Commission, targets and performance

| Table | Key fields | Constraints / purpose |
|---|---|---|
| policy_versions | policy_type, policy_key, version_no, scope_json, conditions_json, config_json, priority, effective_from, effective_to?, status, approved_by? | immutable published; validated schema per type; deterministic selection |
| sales_attributions | order_id, employee_id, team_id_snapshot?, branch_id_snapshot, split_fraction, effective_at, approval_id? | splits sum 1 per order when enabled; attribution locked at qualifying event |
| commissions | commission_no, beneficiary_id, order_id?, renewal_id?, source_event_id, source_line_id?, policy_version_id, basis_amount, rate?, split_fraction, amount, currency, status, calculation_key, qualified_at? | unique calculation_key across retries |
| commission_adjustments | commission_id, source_event_id, signed_amount, reason, approval_id?, status | unique source+commission+adjustment kind; immutable approved |
| payout_batches | batch_no, period_start, period_end, currency, status, total_amount, paid_at?, reference?, evidence_attachment_id? | immutable paid |
| payout_batch_items | payout_batch_id, commission_id?, adjustment_id?, beneficiary_id, amount | exactly one source entry; unique active allocation |
| targets | target_no, assignee_type, assignee_id, metric_key, period_type, period_start, period_end_exclusive, currency?, product_id?, status | validate assignee; no ambiguous overlaps |
| target_versions | target_id, version_no, target_value, effective_from, effective_to?, approved_by?, reason? | immutable published versions |
| evaluations | employee_id, period_start, period_end_exclusive, policy_version_id, version_no, evaluator_id, status, system_score?, adjustment?, final_score?, published_at?, acknowledged_at? | unique employee/period/version |
| evaluation_items | evaluation_id, metric_key, actual_value?, benchmark_value?, weight, normalized_score?, contribution?, source_query_snapshot_json | missing value distinct from zero |
| coaching_actions | evaluation_id, title, owner_id, due_date?, status, visibility | scoped access |

### 7.9 Shared operational tables

| Table | Key fields | Constraints / purpose |
|---|---|---|
| approval_requests | entity_ref_id, domain, requester_id, policy_version_id, submitted_version, submitted_hash, status, reason, requested_at | snapshot binding |
| approval_steps | approval_request_id, sequence_no, approver_scope, assigned_user_id?, state, decided_by?, decided_at?, decision_note? | unique request/step; immutable decisions |
| attachments | entity_ref_id, object_key, original_name, mime, byte_size, checksum, scan_status, visibility, uploaded_by | private object key; never public bucket |
| comments | entity_ref_id, author_id, body, visibility, edited_at?, archived_at? | sanitize and scope |
| audit_events | actor_id?, organization_id, branch_id?, action, entity_type, entity_id?, occurred_at, request_id, outcome, safe_diff_json, reason? | append-only; restricted read |
| notifications | recipient_id, event_type, entity_ref_id?, title, body, created_at, read_at?, dedupe_key | unique recipient/dedupe key |
| notification_deliveries | notification_id?, channel, recipient_ref, status, attempt_count, provider_ref?, scheduled_at, sent_at?, error_code? | no plaintext secrets |
| outbox_events | event_id, event_type, aggregate_type, aggregate_id, payload_json, occurred_at, processed_at?, attempts | unique event ID; commit with domain change |
| jobs | type, dedupe_key, safe_payload_json, scheduled_at, status, attempts, next_retry_at?, lease_until?, last_error_code? | unique active dedupe key; durable queue |
| idempotency_keys | actor_id, operation, key, request_hash, response_ref, expires_at | unique org/actor/operation/key; reject different payload reuse |
| export_jobs | requester_id, report_type, filters_json, scope_snapshot, format, status, object_key?, expires_at?, requested_at | recheck access at execution and download |
| import_jobs | requester_id, file_ref, mapping_json, options_json, status, success_count, failure_count, error_file_ref? | row-level result and dedupe |
| templates | type, key, language, version_no, content_json, status | immutable published version |
| settings_versions | category, version_no, data_json, effective_from, changed_by | schema validated; sensitive secrets excluded |
| saved_views | user_id, route, name, filters_json, columns_json | user-scoped |
| generated_documents | entity_ref_id, version_no, template_version_id, object_key, checksum, generated_at, document_type | immutable issued artifact; private |

### 7.10 Database indexes and transactions

Index foreign keys and common composites: `(organization_id, branch_id, status)`, `(organization_id, owner_id, status)`, `(organization_id, assignee_id, status, due_at)`, `(organization_id, customer_id, issue_date)`, `(organization_id, contract_id, cycle_index)`, `(organization_id, occurred_at)` for audit/activity, `(organization_id, effective_date)` for payment events. Use normalized contact search indexes and safe full-text search. Add partial unique indexes for one active accepted quote/order, active payout allocation and active primary contact. Use exclusion constraints or transactional validation for effective date/contract overlap. Verify query plans with representative data. Cross-tenant joins explicitly constrained; consider database row-level security as defense in depth.

Critical transactional operations: prospect conversion; quote acceptance + order + attribution; invoice issuance + sequence + source billing check; payment posting + allocations; reversal + compensating events; credit issuance + balance adjustment; handover generation; renewal activation + next period; commission calculation dedupe; payout posting. Use row locks or appropriate serializable transactions with retry for financial concurrency; never rely on a client-computed balance.

---

## 8. Backend and API contract

### 8.1 API conventions

Base path `/api/v1`. Same-origin authenticated browser calls by default. JSON request/response except upload/download. Cookie session with secure HttpOnly SameSite attributes and CSRF protection for state-changing requests; if token-based clients are introduced, use short-lived tokens and documented rotation. All inputs validated with shared schemas at server boundary, then domain-specific checks. Do not trust `organization_id`, permission, owner, totals, approval flags or user ID from client without server validation; derive tenant/actor from session. API endpoint naming below is normative at functional level; equivalent typed RPC allowed if repository follows it and all contracts maintained.

List query parameters: `q`, `page`, `pageSize` (max 100), `sort` (allowlist), `order=asc|desc`, `status`, `branchId`, `ownerId`, `from`, `to`, plus endpoint-specific filters. Date range interpreted in business timezone and translated to half-open UTC interval when querying timestamps. No arbitrary SQL expressions. Response:

```json
{
  "data": [{"id": "opaque-id", "number": "DEMO-001", "status": "draft", "version": 1}],
  "meta": {"page": 1, "pageSize": 25, "total": 1, "requestId": "opaque-request-id"}
}
```

Detail response `{ "data": { ... }, "meta": { "requestId": "..." } }`; decimal quantities and money are strings, timestamp ISO 8601 UTC, dates YYYY-MM-DD. Mutations accept `expectedVersion` or `If-Match` for existing mutable record. Use `Idempotency-Key` header for creation/conversion/issue/post/accept/renew/commission payout and other retry-sensitive operations. Key scoped to authenticated actor+operation+tenant and payload hash. Repeated matching requests return prior successful result, not duplicate records; changed payload returns conflict. Define key retention per workflow; financial invariants remain after key expires.

Error contract:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Please review the highlighted fields.",
    "fields": {"dueDate": "Due date must not be before issue date."},
    "requestId": "opaque-request-id"
  }
}
```

HTTP 200/201 success, 202 asynchronous accepted, 204 only when no response, 400 malformed, 401 unauthenticated, 403 forbidden (non-disclosing 404 for inaccessible specific record when appropriate), 404 not found, 409 state/concurrency conflict, 413 upload too large, 422 domain validation, 429 rate limit with retry indication, 500 unexpected with request ID. Never return stack, SQL or secrets. API schemas and examples maintained in OpenAPI or equivalent typed contract.

### 8.2 Endpoint inventory

Notation: `L/C` = GET list + POST create; `R/U` = GET detail + PATCH mutable record; `A` = POST `/:id/actions/:action` with reason/evidence/version as appropriate. No generic status update through PATCH for protected transitions. All base routes below are under `/api/v1`.

| Resource | Base path | Required actions / extra routes |
|---|---|---|
| Identity | `/auth` | POST login, logout, forgot-password, reset-password, activate, mfa/verify, mfa/enroll, mfa/recovery; GET session; provider-managed equivalents allowed |
| Profile | `/me` | GET/PATCH profile; GET permissions, sessions; POST password/change, sessions/:id/revoke, security changes |
| Dashboard | `/dashboard` | GET role-scoped summary, widgets and drilldown filters |
| Search | `/search` | GET query by category, scope, page |
| Notifications | `/notifications` | GET list/unread-count; POST /:id/read, /:id/unread, /read-all |
| Activities | `/activities` | L/C, R/U, A void; GET linked history |
| Prospects | `/prospects` | L/C, R/U, A qualify, convert, disqualify, reopen, assign, archive; GET duplicates |
| Leads | `/leads` | L/C, R/U, A move-stage, mark-lost, reopen, assign; GET /pipeline |
| Follow-ups | `/followups` | L/C, R/U, A start, complete, reschedule, assign, cancel, reopen; GET /calendar |
| Customers | `/customers` | L/C, R/U, A assign, archive, merge; GET /duplicates, /:id/summary, /:id/history, /:id/statement; contacts and addresses nested CRUD |
| Imports | `/imports` | POST upload/validate/commit; GET /:id status/errors; permissioned download |
| Products | `/products` | L/C, R/U, A publish, retire, revise-price; GET /:id/price-history |
| Packages | `/packages` | L/C, R/U draft, A submit, publish, revise, retire; GET /:id/versions |
| Price lists | `/price-lists` | L/C, R/U draft, A publish, retire; GET effective-price lookup |
| Quotes | `/quotes` | L/C, R/U draft, A submit, send, accept, reject, revise, cancel; POST /calculate (preview only); GET /:id/versions, /:id/document |
| Orders | `/orders` | GET list/detail; A invoice-draft, handover, create-project, create-contract, cancel; GET /:id/billable-items |
| Invoices | `/invoices` | L/C, R/U draft, A issue, send, void; GET /:id/balance, /:id/document, /:id/allocations |
| Payments | `/payments` | L/C, R/U recorded, A post, allocate, unallocate, reconcile, reverse, cancel; GET /:id/receipt |
| Collections | `/collections` | GET aging, workbench; POST promises, reminder-preview, reminder-confirm |
| Credit notes | `/credit-notes` | L/C, R/U draft, A submit, issue, cancel, correct; GET /:id/document |
| Projects | `/projects` | L/C, R/U, A assign, start, hold, resume, submit-delivery, accept, close, reopen, cancel; nested tasks/milestones/deliverables |
| Contracts | `/contracts` | GET list/detail, A activate, amend, assign, suspend, resume, cancel, generate-renewal; GET /:id/periods |
| Renewals | `/renewals` | GET list/detail/calendar; PATCH allowed draft terms; A propose, quote, accept, invoice, activate, decline, lapse, reopen, assign; POST /generate-due (job) |
| Commissions | `/commissions` | GET list/detail; A calculate, submit, adjust; POST /calculate-period (job); approvals handled via approval endpoint |
| Payout batches | `/payout-batches` | L/C, R/U draft, A submit, cancel, record-paid; GET /:id/export |
| Performance | `/performance` | GET summary, employee/:id, metrics, leaderboard |
| Targets | `/targets` | L/C, R/U draft, A publish, amend, lock, cancel, copy; GET /:id/actuals |
| Evaluations | `/evaluations` | L/C, R/U draft, A calculate, review, publish, acknowledge, request-review, lock, revise |
| Reports | `/reports` | GET registry, GET /:type with filters, GET /:type/drilldown; POST /:type/export |
| Exports | `/exports` | GET list/detail, A cancel/retry; GET /:id/download |
| Approvals | `/approvals` | GET list/detail; A approve, reject, reassign, cancel; creation triggered by domain submission |
| Users | `/admin/users` | GET list/detail, POST invite, PATCH profile, A enable, disable, resend-invite, revoke-sessions, assign-role, revoke-role |
| Roles | `/admin/roles` | L/C, R/U, A archive, duplicate; GET permission registry |
| Teams/branches | `/admin/teams`, `/admin/branches` | L/C, R/U, A archive, assign-member (teams) |
| Settings | `/admin/settings` | GET categories; GET/PATCH /:category with version; POST validate |
| Policies | `/admin/policies` | L/C, R/U draft, A validate, simulate, submit, publish, retire |
| Templates | `/admin/templates` | L/C, R/U draft, A preview, test-send, publish, retire |
| Audit | `/admin/audit` | GET list/detail, POST export |
| Jobs/system | `/admin/jobs`, `/admin/system` | GET queue list/detail, A retry/cancel; GET system/health-summary, POST sanitized diagnostics export/operation request |
| Attachments | `/attachments` | POST initiate, complete-upload; GET /:id, /:id/download; A archive (allowed types only) |
| Comments | `/comments` | GET by entity, POST create, PATCH own when permitted, A archive |
| Timeline | `/timeline` | GET entity type/id with safe event pagination |

Nested endpoints inherit parent scope; no access by guessed child ID. All `actions` map to domain service state transitions. Every list page uses the list endpoint, every form uses create/update endpoint, every detail action uses explicit transition endpoint. Approval decisions return approval status and permitted subsequent action, not automatic blanket write authorization. Document and export download endpoints validate user and current grants before issuing private signed URL or streaming bytes.

### 8.3 Critical request examples (fictional data)

Create prospect with initial follow-up:

```json
{
  "name": "Sample Business",
  "companyName": "Sample Business",
  "sourceCode": "referral",
  "sourceDetails": "Example referral",
  "ownerId": "staff-id",
  "initialFollowup": {
    "subject": "Discuss service requirements",
    "type": "call",
    "dueAt": "2027-01-05T04:30:00Z",
    "priority": "normal"
  }
}
```

Quote calculation input (server resolves price and tax policies):

```json
{
  "customerId": "customer-id",
  "leadId": "lead-id",
  "currency": "LKR",
  "issueDate": "2027-01-05",
  "validUntil": "2027-01-19",
  "items": [{"productId": "product-id", "quantity": "2", "discountType": "percent", "discountValue": "5"}],
  "advancePercent": "30"
}
```

Accept quotation (`POST /quotes/:id/actions/accept`):

```json
{
  "quoteVersionId": "approved-version-id",
  "expectedVersion": 4,
  "acceptedDate": "2027-01-06",
  "acceptedByName": "Authorized customer representative",
  "evidenceAttachmentId": "attachment-id"
}
```

Create recorded payment:

```json
{
  "customerId": "customer-id",
  "amount": "50000.00",
  "currency": "LKR",
  "methodCode": "bank_transfer",
  "externalReference": "DEMO-REF-001",
  "receivedAt": "2027-01-06T06:00:00Z",
  "allocations": [{"invoiceId": "invoice-id", "amount": "40000.00"}],
  "notes": "Demonstration only"
}
```

This leaves LKR 10,000 unapplied only if credit policy permits. Recorded status does not affect posted balance until approved posting. Allocation validation repeats under lock at posting time.

Complete follow-up:

```json
{
  "expectedVersion": 2,
  "outcome": "interested",
  "notes": "Requested proposal",
  "nextFollowup": {"subject": "Review proposal", "type": "call", "dueAt": "2027-01-08T04:30:00Z"}
}
```

Server sets actor/completion timestamp, creates corresponding activity and optional next task within transaction. Do not accept fabricated audit actor from JSON.

---

## 9. Business calculations, reporting and automation

### 9.1 Quote/invoice pricing

Use exact decimal arithmetic. Each line has `quantity > 0`, non-negative unit price, discount not exceeding gross line. Percentage inputs normalized to fraction. Proposed calculation order:

1. `line_gross = quantity × unit_price`.
2. `line_discount = fixed_amount OR line_gross × discount_rate`.
3. `line_net_before_order_discount = line_gross − line_discount`.
4. Allocate approved order-level discount proportionally across eligible net lines. Assign rounding remainder deterministically to valid lines so allocated amounts exactly equal requested discount. No negative line net.
5. `line_net = line_net_before_order_discount − allocated_discount`.
6. `line_tax = round(line_net × applicable_tax_rate, currency_scale)` if tax-exclusive policy. Tax-inclusive pricing requires explicit separate formula and test fixtures.
7. `line_total = line_net + line_tax`; document subtotal/discount/net/tax/grand total are sums of rounded components using configured rounding policy.
8. `required_advance = round(grand_total × advance_fraction)` where applicable; it is not a payment or revenue metric.

Do not infer a Sri Lankan tax rate from this document. Configure tax codes/effective dates and rounding/numbering rules with qualified local finance review before production. Use tax snapshots, not present-day tax tables for issued documents. Discount and margin thresholds configurable by role/branch/product.

### 9.2 Receivables and payment calculations

For issued non-void invoice at as-of date:

- `collectible = invoice_grand_total − effective_issued_credits`.
- `applied = sum(effective_posted_allocations) − sum(effective_allocation_reversals)`.
- `outstanding = collectible − applied`; invariant non-negative after approved unapplied-credit reallocation.
- `unapplied_payment = effective_posted_payment_amount − effective_allocated_amount − effective_refunds` using event ledger semantics so reversal/refund not subtracted twice.
- Payment status unpaid if applied=0 and collectible>0; partial if 0<applied<collectible; paid if collectible>0 and outstanding=0; credit-settled if collectible=0. Display `advance/partial` as a human label only for eligible payment context.
- `overdue_days = max(0, as_of_local_date − due_date)` only when issued and outstanding>0. Due today not overdue.
- Aging bucket applied per invoice outstanding amount, not original invoice total.

Example (fictional LKR, no tax assumption): invoice 100,000; posted allocation 30,000; issued credit 10,000; outstanding 60,000. A recorded unposted payment of 20,000 does not change outstanding. Reversal of 30,000 allocation returns outstanding to 90,000 if no other event. Finance reports separate received date, effective date and posted timestamp. Backdating controlled and audited; locked reporting periods require approval.

### 9.3 Sales performance metric dictionary

| Metric | Definition / source |
|---|---|
| New prospects | Count distinct valid prospect creation events in selected period |
| Qualified leads | Distinct first qualification events in period; do not count reopening repeatedly |
| Open pipeline value | Sum estimated value of open leads at as-of time; per currency |
| Weighted pipeline | Sum open estimated amount × probability at as-of time; forecast, not actual sales |
| Net booked sales | Sum confirmed order net-before-tax value attributed to period, less effective cancellation/approved order adjustment events; renewal booked sales separately or included by explicit filter |
| Net invoiced | Issued invoice net-before-tax less issued credit net, using document/effective dates; void treatment explicit |
| Posted collections | Effective posted customer receipts less effective reversals/refunds for chosen period; not limited to invoices issued in same period |
| Outstanding receivables | Sum effective invoice outstanding at as-of date |
| Sales volume | Quantity of confirmed order items per product/unit; do not add incompatible units into meaningless grand total |
| Win rate | Won / (won + lost) among leads closed in period × 100; denominator excludes open leads |
| Cohort conversion | Leads/prospects in entry cohort reaching specified later stage by as-of date / entry cohort count; label observation horizon |
| Follow-up completion | Completed tasks due in period / eligible tasks due in period × 100; exclude valid cancelled with explicit policy |
| On-time follow-up | Tasks completed by applicable due timestamp / eligible tasks due in period × 100; original due date preserved to detect rescheduling abuse |
| Activity count | Valid nonvoid completed activities with occurred date in period, by type/outcome |
| Target attainment | Actual matching metric/scope/period/unit divided by target × 100; no denominator = N/A; show >100% raw attainment |
| Project on-time delivery | Closed/accepted projects with actual acceptance date ≤ committed due date / eligible closed projects |
| Renewal retention | Eligible contract cycles due in cohort that activate by configured cutoff / eligible cycles due; do not count not-yet-due in denominator |
| Renewal collection | Posted allocations to renewal invoices for specified period/currency |
| Commission eligible | Sum qualified commission entries plus approved adjustments not yet paid; estimated, approved and paid shown separately |

Define fiscal periods and reporting timezone centrally. Include source attribution and effective dates on drilldown. Ratios use decimal precision and round only at display. N/A for zero denominator; percentages never silently substitute 0 or 100. Currency filters mandatory when multiple currencies; no cross-currency sum without approved rate source/date and conversion policy. Default system supports LKR only until multi-currency rules configured. Revenue recognition is distinct from booked or invoiced sales and not implemented as formal accounting in this specification.

### 9.4 Commission calculation policy

Commission basis must be selected by management: confirmed order net, eligible invoice net, posted collection net of tax or another approved event. Suggested conservative default is eligibility on posted collection proportionally attributed to net-before-tax invoice lines; exact agreement requires confirmation. Estimated entries may be shown before qualifying event but not payable. For payment basis, allocate receipt to invoices and eligible line components; exclude tax and credited amounts, never pay on unapplied credit. Partial payments qualify only for incremental eligible portion. Store calculation key for `(beneficiary, policy version, source event, source line, commission kind)` and enforce uniqueness. Splits are attribution percentages that sum to 100% where used. Rate tiers need explicit marginal vs all-in mode and period handling; implement only approved modes. Rule priority and effective date resolve conflict; no silently picking largest rate.

Example only: eligible net collection 40,000 × 5% × 100% salesperson attribution = 2,000 LKR. If approved split 60/40 with same applicable rate, allocate 1,200 and 800. If qualifying collection is reversed after payout, generate negative adjustment based on original rule and source, subject to agreement; do not change original paid entry. No production rate is prescribed. Taxes, payroll withholding and legal obligations handled by approved payroll/finance workflow outside this generic computation.

### 9.5 Employee evaluation calculation

Policy version defines metric weights, benchmarks, score direction, cap and missing-data treatment. For higher-is-better metric with positive benchmark: `normalized_score = min(score_cap, max(0, actual/benchmark × 100))`; percentage-based quality metrics may use defined target normalization. Lower-is-better metrics need explicit formula; avoid divide-by-zero. `weighted_contribution = normalized_score × weight_fraction`. Suggested base score cap 100 per metric while actual attainment is shown uncapped; optional bonus separately approved. `system_score = sum(contributions)` if all valid; missing denominator either mark incomplete or proportionally reweight valid metrics under published policy and display adjusted weights. `final_score` = system score + approved bounded adjustment; log reasons. Never evaluate salesperson solely by count of activity; include conversion/quality/collections with attributable scope. Use locked source snapshot, metric period, rule version and actual IDs/query definition to reproduce published score. Employee review and appeal supported.

### 9.6 Renewal dates and cycle logic

Contract initial period index 0, first renewal cycle 1 by proposed convention. Use half-open periods `[start_date, end_date_exclusive)` and display service end to user as last included day. For yearly term, advance calendar year from contractual anniversary, not 365 days; for month-end/leap-day use documented clamp or anniversary rule. Due date may be earlier than next start per billing terms. Generate exactly one renewal per contract/cycle at configured lead time. If due and incomplete, mark derived overdue; grace expiration may transition lapsed only under policy and with audit. Do not auto-activate or invoice purely because date passed unless explicitly configured and approved. Next period activation is transactional and cannot overlap; create future reminder schedule once. Cancellation suppresses future renewals/reminders as of effective date.

### 9.7 Background jobs and notifications

Use transactional outbox + worker. Schedule based on business timezone, execute UTC timestamps. Each job claims lease, retries transient failures with exponential backoff/jitter, dead-letters after configured max attempts; idempotent handler rechecks entity status and permission/service scope before side effect. No duplicate financial mutation from retries. Email provider idempotency where supported, delivery state tracked; email failure does not roll back successful business transaction. Do not claim sent until provider confirms acceptance; acceptance is not guaranteed recipient delivery.

| Job/event | Trigger | Result / dedupe key |
|---|---|---|
| Task reminder | Configured offset before due | Notify assignee; task ID + due version + offset + channel |
| Task overdue escalation | Open past due + policy delay | Notify assignee/manager within scope; task ID + escalation interval |
| Quote expiry | Valid-until passed, not accepted | Mark eligible open version expired; version ID + expiry |
| Invoice due reminder | Configured days before/after due | Recheck outstanding and preferences; invoice ID + due version + offset |
| Renewal generation | Daily scheduler / manual approved request | Upsert cycle; contract ID + cycle index |
| Renewal reminder | Configured offset | Recheck contract/renewal terminal state; renewal ID + offset + channel |
| Project deadline | Approaching/overdue milestone | Notify project owner/manager; project/milestone ID + due version |
| Approval assignment | Request submitted/escalation | Notify current eligible approver; request ID + step |
| Commission calculation | Qualifying event posted/confirmed | Create entries idempotently; source event + rule + beneficiary/line |
| Commission reversal | Qualifying event reversed/credited | Create adjustment once; reversal event + original entry |
| Target evaluation | Period close or manager request | Draft reproducible score; employee + period + policy version |
| Document render | Issue/send/download as required | Immutable PDF snapshot with checksum; entity + document version |
| Report export/import | Explicit user request | Scoped async artifact, job progress and notification |
| Invitation/reset email | Auth workflow | Secure provider delivery, expiry, no token logging |
| Retention cleanup | Scheduled | Expire temporary artifacts per policy, never destroy required immutable financial records |

Notification channels: in-app required; email optional/configured; SMS/WhatsApp only when provider and consent/authorization are configured. Notification preferences can disable optional messages, not security-critical alerts required by policy. Quiet hours shift nonurgent delivery; no automatic unsolicited customer messaging without appropriate consent/approved operational basis. Provide opt-out where applicable. No Gmail/WhatsApp integration assumed. Log safe template version and recipient reference, not sensitive body unnecessarily.

---

## 10. Security, infrastructure and operational requirements

### 10.1 Security checklist

- Authentication through vetted provider/library; strong password hashing if locally managed (Argon2id or provider-approved equivalent); MFA for privileged accounts; rate limiting on login/reset/MFA/invite; secure session rotation, expiration and revocation.
- TLS in transit, encryption at rest for DB/object storage/backups, secrets in deployment secret store; no API keys or production data in source control or frontend bundle.
- Server-side authorization at every API, query, action, document, export and worker; organization/branch/team/owner scope enforced before fetching. Test IDOR and cross-tenant access. Optional database RLS defense in depth; do not depend only on client route guards.
- CSRF protection for cookie-authenticated mutations, secure cookies, strict origin validation and CORS allowlist, CSP and appropriate security headers, output encoding and sanitization; no raw user HTML execution; parameterized SQL/ORM.
- Upload allowlist (e.g., PDF, PNG, JPEG, CSV based on context), configurable max size, content signature check, malware scan/quarantine, random private object key, signed downloads, no executable file rendering in same origin. Reject path traversal and unsafe remote fetches.
- Protect personal data: minimize collection, field-level access for phone/email/tax and cost data, restrict exports, mask secrets and bank references, documented retention/access correction process. Confirm local privacy and accounting obligations before deployment; this is not a legal compliance certification.
- Append-only audit for auth/security, scope/role changes, price/discount approvals, quote acceptance, issued docs, payment/credit/reversal, project acceptance, renewal activation, commission payout and settings changes. Store actor, timestamp, action, target, outcome, request ID, safe before/after and reason. No password/token/MFA secrets.
- Sensitive actions optionally require recent reauthentication; finance maker/checker; last admin protection; archive instead of delete where historical relations exist. Review permissions periodically.
- Dependency scanning, secret scanning, static analysis and regular patching; security test before go-live; least-privilege service accounts and private DB network.

### 10.2 Environments and configuration

Development, test/CI, staging and production isolated. Use synthetic/demo data outside production unless properly authorized and anonymized. `.env.example` documents variable names only:

```dotenv
APP_BASE_URL=
DATABASE_URL=
AUTH_SECRET=
AUTH_PROVIDER_CONFIG=
OBJECT_STORAGE_ENDPOINT=
OBJECT_STORAGE_BUCKET=
OBJECT_STORAGE_ACCESS_KEY=
OBJECT_STORAGE_SECRET_KEY=
EMAIL_PROVIDER_API_KEY=
EMAIL_FROM=
QUEUE_CONNECTION=
APP_TIMEZONE=Asia/Colombo
APP_DEFAULT_CURRENCY=LKR
LOG_LEVEL=info
```

Actual variables depend on chosen stack/provider. Validate required config at startup; fail safely if missing. Default currency/timezone as organization setting with environment bootstrap fallback. Do not expose secret variables to client. Email integration optional in development with safe local capture.

### 10.3 Deployment topology

Browser → TLS load balancer/reverse proxy → application instances → private PostgreSQL and private object storage. Separate worker process shares domain modules and uses limited service role. Durable queue/outbox database or managed queue. Database migrations run once in release pipeline with backup and compatibility review; never destructive auto-sync in production. Health endpoints for liveness/readiness with no sensitive details, internal operational dashboard for detailed metrics. Infrastructure as code or documented reproducible setup, CI builds/test/lint/type checks/migration verification. Rolling or controlled deploy with rollback plan; schema changes backward-compatible where possible.

### 10.4 Backup, recovery and monitoring

Proposed baseline targets (confirm business needs): RPO <= 24 hours for full backup baseline, improve with point-in-time recovery for financial records; RTO <= 4 hours subject to infrastructure. Daily encrypted DB backup plus continuous/WAL recovery if configured, versioned storage, separate access and retention policy. Test restore in isolated environment regularly, verify document checksums and financial reconciliation, record actual recovery times. Production restore requires approval and rollback plan. Monitor API error rate/latency, database load, storage, queue lag, failed jobs, auth anomalies, backup freshness and financial reconciliation differences. Alert designated staff; logs structured with request/event IDs and redaction. Do not promise guaranteed uptime without measured infrastructure.

### 10.5 Performance and accessibility acceptance

Proposed targets under representative load: list page first response p95 < 1s server latency for indexed queries; common UI interaction responsive; dashboard heavy aggregates use scoped cache/read model with freshness label; reports/export asynchronous for large data; page size capped; no N+1 queries or loading all records into browser. Load test with expected company dataset and concurrent staff counts (not supplied). Cache keys include tenant and permission scope; invalidate after mutations. Accessibility: WCAG-oriented keyboard navigation, visible focus, form labels/errors, semantic headings/tables, contrast, screen-reader announcements, accessible alternatives to charts/drag-drop and responsive support at 320px width. Verify rather than claim formal conformance. Support latest approved desktop/mobile browsers; offline writes not supported by default.

---

## 11. Testing, build plan and definition of done

### 11.1 Test matrix

| ID | Scenario | Expected result |
|---|---|---|
| T01 | Login valid account, invalid password, disabled account | Valid session only for active account; generic failures; rate limit |
| T02 | Invite/reset token reuse/expiry, MFA recovery reuse | Rejected, no duplicate activation or session |
| T03 | Salesperson changes URL to colleague/customer in other scope | Denied/non-disclosing 404; no sensitive data in search/export |
| T04 | Admin grants unheld permission or disables last admin | Rejected and audited |
| T05 | Prospect created from observation/referral/contact | Source captured; optional follow-up atomic; duplicate warning |
| T06 | Convert same prospect concurrently | Same or conflict result; no duplicate canonical lead/customer |
| T07 | Move lead won without confirmed order | Rejected; mark lost requires reason |
| T08 | Follow-up complete with next task, repeated submission | One completion/activity/next task; original due history preserved |
| T09 | Quote line math, fixed package, rounding, discounts | Server exact totals equal expected fixtures; invalid discount rejected |
| T10 | Quote requires approval; requester self-approves | Rejected by default; approved snapshot hash enforced |
| T11 | Concurrent quote accept or expired quote accept | One order; expiry exception required |
| T12 | Revise quote/product price after issue | New version; historical snapshot unchanged |
| T13 | Invoice from same order lines twice | Second overbilling rejected transactionally |
| T14 | Concurrent invoice issuance | Unique document number; no duplicate billing |
| T15 | Partial advance, recorded unposted, full settlement | Only posted allocations affect balance; statuses correct |
| T16 | Two simultaneous payments exceed invoice outstanding | One valid outcome or adjusted request; no negative invoice balance |
| T17 | Unapplied credit, allocation, reversal | Event totals reconcile; no double subtraction |
| T18 | Credit note on partially/fully paid invoice | Credit cap enforced; excess handled as approved unapplied/refund policy |
| T19 | Void invoice with effective allocations | Blocked until valid correction workflow |
| T20 | Project created from eligible sale twice; milestone dependency cycle | Duplicate prevented; dependency rejected |
| T21 | Close project without mandatory acceptance | Rejected unless approved exception; payment status unaffected |
| T22 | Renewal job retried; leap day/month end; year 1/2/3+ | One cycle per term; dates match configured anniversary policy |
| T23 | Renewal accepted but activation criteria unmet | Remains awaiting activation; no overlapping service term |
| T24 | Commission on partial collections, split and reversal | Exact incremental calculation, original policy reference, dedupe |
| T25 | Add same commission to two payout batches | Conflict; paid immutable; later adjustment traceable |
| T26 | Target zero/no denominator, overachievement, team transfer | N/A or valid >100% raw; historic attribution unchanged |
| T27 | Evaluation weights not 100%, missing metric, manual override | Invalid policy rejected; published missing rule/adjustment audited |
| T28 | Reports across midnight Colombo, fiscal periods, as-of reversals | Correct boundary and source event semantics |
| T29 | Export with revoked grant / malicious CSV cell | Download denied; spreadsheet formula neutralized |
| T30 | Upload executable, oversized, unauthorized attachment access | Reject/quarantine; no public access |
| T31 | Duplicate background job, provider failure, worker crash | Idempotent retry; safe visible failure; no double business transaction |
| T32 | Network loss after submit; edit concurrency conflict | Retry safely; preserve inputs; no duplicate mutation |
| T33 | Keyboard-only login/forms/tables/kanban, mobile width | All primary actions accessible; no clipped critical content |
| T34 | Backup restore test, schema migration rollback/recovery | Verified restored records/documents and reconciled totals |
| T35 | Complete end-to-end sale → payment → project → renewal → commission | All records linked, dashboard values match source ledger and scoped reports |

Unit tests for decimal calculations, policies, date boundaries, state transitions and authorization. Integration tests against real relational DB with migrations and concurrency. E2E tests for every role and core page action, including failures. Use mock provider only for test email/storage, not fake business persistence. Test report aggregate equals sum of authorized drilldown with same filters. Add accessibility and responsive screenshot checks. Seed fictional users/records clearly marked demo; no shared production default passwords.

### 11.2 Implementation milestones (dependency order)

| Milestone | Deliverables | Exit criteria |
|---|---|---|
| M0 Foundation | Repo, migrations, CI, design tokens, reusable UI, auth, roles/scopes, organization setup, shell | Login/activation/MFA, protected routes, authorization and audit tested |
| M1 CRM | Prospects, leads, customers, activities, follow-ups, search | One customer lifecycle, due tasks, conversion and duplicate handling verified |
| M2 Catalog and sales | Products, packages, price lists, quote builder, approvals, versions, orders | Exact pricing, approval binding, quote PDF, unique order |
| M3 Billing | Invoices, payments, allocations, credits, collections, documents | Concurrency, reconciliation and immutable snapshots verified by finance |
| M4 Back office | Projects, delivery, contracts, renewal cycles and reminders | Handover, acceptance, due generation and nonoverlap tests pass |
| M5 Incentives and performance | Commission rules, entries/payouts, targets, evaluations | Approved business rules, traceable calculations and locked evaluations |
| M6 Reporting and hardening | Dashboards, reports, exports, admin tools, background jobs, monitoring, restore drills | End-to-end metrics reconciled; security, accessibility, performance and UAT passed |

Build vertical slices: migration → domain service → permission policy → API → UI → tests → documentation. Keep all routes accessible only when functional; if phased deployment, hide unimplemented pages behind feature flags rather than placeholder menus. No deployment time estimate or staffing assumption is prescribed.

### 11.3 Configuration decisions requiring business owner confirmation

| Decision | Proposed starting point / unresolved choice |
|---|---|
| Company structure | Single organization, optional branches and sales teams; confirm actual hierarchy |
| UI language and branding | English translation-ready; confirm Sinhala/Tamil needs, logo and colors |
| Source categories | Observation/referral/contact; confirm additional channels and mandatory fields |
| Sales stages and quotation approvals | Qualified/discovery/proposal/negotiation; confirm thresholds and approvers |
| Products/packages | Product, service, recurring service; confirm real SKU catalogue and customer-specific pricing |
| Invoice numbering, tax and rounding | Configurable; require local finance approval; no assumed tax rate |
| Advance/credit policy | Configurable percent, billing vs unapplied deposit, due terms and posting permissions |
| Project delivery | Confirm start gate, acceptance criteria, mandatory milestones and payment clearance |
| Renewal periods | Cycle 1 first renewal after original term; confirm year numbering, grace, notice, activation and pricing |
| Commission | Confirm earning trigger, net/gross basis, rates, split, caps, tiering, reversals and payout schedule |
| Targets | Confirm periods, quantities, hierarchy, revenue definition and distribution |
| Evaluation | Confirm weights, benchmarks, cap, missing metrics, employee review process |
| Messaging | Confirm provider, templates, recipient consent and reminders/escalation |
| Accounting/integrations | No general ledger/payment gateway assumed; decide external accounting, payroll or gateway needs |
| Privacy/retention | Confirm applicable legal and recordkeeping obligations, backup and access policies |
| Scale and hosting | Confirm user volume, data size, budget, deployment region, availability and recovery goals |

### 11.4 Definition of done for every page

- Route implemented with real authentication and authorization, responsive layout, accessible controls and expected navigation.
- All listed UI elements, actions and forms wired to real data; loading, empty, error, forbidden, conflict and validation states handled.
- Persistent DB model, migrations, server validation, scoped queries, transactional state transitions and audit events exist.
- Financial amounts and metrics use canonical calculation services, not copied formulas or static demo figures.
- Filters, sort, pagination and export honor permission and exact selected scope; no stale or fabricated data.
- Side effects and reminders idempotent, queue status observable, error and retry safe.
- Tests cover success, failure, unauthorized access, duplicate submission, concurrency where relevant and mobile/keyboard use.
- Documentation updated; no production secrets, unreviewed business defaults, broken routes, `TODO` controls or fake success messages.

### 11.5 Instructions for AI coding agent / developer

Treat this file as the single proposed functional specification. First inspect existing repository (if any) and preserve compatible conventions; do not erase working code. Create architecture decision records for stack deviations. Implement the milestones in order, and update a separate progress checklist by route ID and test ID. Ask the business owner only for decisions that block production configuration, and use clearly named development-only fixture policies for unresolved tax, rates and branding. Never silently invent actual business data. For each slice, deliver migrations, domain code, UI, tests and a short implementation note. Run lint, typecheck, tests and build, fix failures, and report actual results; do not claim passing tests without running them. Use proper auth and database-backed persistence from the beginning. Build reusable components once; enforce all state transitions server-side. Do not implement payment gateway or external email/SMS/WhatsApp sending with fake credentials or assume authorization to send real customer messages. No public signup unless approved scope change. Deployment requires UAT, security review, finance sign-off, backup and recovery verification and confirmed configuration decisions.

### 11.6 Minimum end-to-end demo scenario

Use fictional organization, salesperson, manager, back-office and finance accounts. Seed one product and one recurring service with test pricing/commission policy. Salesperson logs observation prospect, schedules and completes follow-up, converts to lead, creates quotation with recurring and project-required lines, manager approves discount, salesperson records customer acceptance, one order generated. Finance issues invoice, records/posts partial advance, then balance payment, verifies receivables. Back office accepts handover, delivers project and records customer acceptance, activates initial contract. Worker generates first renewal once, salesperson logs follow-up and customer accepts renewal, finance bills/posts eligible payment, next period activates. Commission entries calculate once from approved source events, finance prepares/approves/records payout. Manager publishes evaluation using period targets. Executive dashboard and reports reconcile to exact source events. Re-run retry-sensitive operations and verify no duplicates. Show permission isolation from a second salesperson. Demo is successful only when persisted records and tests prove the workflow, not when mock screenshots look convincing.

---

**End of SBPMS master specification v1.0.** This Markdown file is a build blueprint, not a deployed application or verified production accounting/compliance system. Confirm the listed business policy decisions before going live.
