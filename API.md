# Workspace API

## Customer acceptance and delivery

Use the authenticated action endpoint and version checks below for each step.

1. Record customer confirmation on the quote with `actions/accept` and `evidence`. Draft, sent and previously submitted quotes support direct customer acceptance. Lead quotes create a confirmed order. Renewal quotes retain the renewal workflow.
2. On the assigned salesperson's order, use `actions/advance_received` with the actual `amount`, `method` and unique payment reference `code`. This issues or reuses one full invoice, posts a receipt and creates one project for each Operations team named on the order.
3. Each team uses `actions/start` and then `actions/close` with delivery `evidence` on its own project. Closing the last project triggers one payment reminder for any unpaid balance.
4. Use `actions/balance_received` on a handed-over or completed order with the same payment fields for each new receipt. Early payments leave the project in Operations. After delivery the reminder updates after partial payments and closes at zero balance.

### Operations routing

Tech Hub and BIZny products go to Tech Hub. Creative Forge products go to Creative Forge. For other categories, supply `operationsTeam` as `Tech Hub` or `Creative Forge` when saving the product. Customer acceptance saves the team for each order line. For older products with no matching category or team, send a field such as `team-2` for line position 2 on acceptance, or when recording the advance on an older order.

Use a team-scoped Project officer role to restrict access to that team's projects. The Projects list and board support the `division` filter.

## Requests

The browser UI uses server-rendered queries and server actions. JSON clients in the same application can use the routes below. The typed inputs and response envelopes are in [lib/api-contract.ts](lib/api-contract.ts). This is a subset of section 8 of the architecture.

Use the signed-in browser session after MFA. A write must send JSON from the exact configured application origin and a fresh UUID in `Idempotency-Key`. Keep the key and body for a retry. On an edit or action also send the current `expectedVersion` or a quoted integer in `If-Match`. Use decimal strings for quantities and money. Supplying totals, tenant or actor IDs fails validation.

## Reads

- `GET /api/v1/me`, `/api/v1/notifications`, `/api/v1/notifications/unread-count` and `/api/v1/dashboard?period=month`. Other periods are today, week, quarter and year. Dashboard values are presentation strings.
- `GET /api/v1/search?q=...&page=1&pageSize=25` and `GET /api/v1/{kind}` use the active permissions. Kinds are the keys in [lib/modules.ts](lib/modules.ts). The payout alias is `payout-batches`. Use `q`, `status`, `branchId`, `ownerId`, `from`, `to`, `page`, `pageSize` up to 100, `sort` and `order`. The date range is inclusive on local creation dates. The sort allowlist is in the typed contract.
- `GET /api/v1/{kind}/{id}` returns the record, fields and document lines. Append `/history` for events. Orders expose `/billable-items` and invoices expose `/balance`.
- `GET /api/v1/reports` returns authorized report types. Use `/api/v1/reports/{type}?start=YYYY-MM-DD&end=YYYY-MM-DD` for JSON. Add `format=csv` or `format=xlsx` for a permitted download. `GET /api/v1/attachments/{id}` streams a private image after checking the parent.

## Writes

Create with `POST /api/v1/{kind}`. For example, a fictional prospect request body is

```json
{
  "title": "Example company",
  "source": "referral",
  "sourceDetails": "Training exercise",
  "priority": "normal"
}
```

Use `PATCH /api/v1/{kind}/{id}` with current version and the full editable form. Module fields are top-level strings. Use `sourceId` on creation for linked records. For a quote supply `packageId` or an `items` array of product IDs in the `product` property, quantity, optional lineDiscount and mode (amount or percent). Price lists additionally accept unitPrice. The server calculates the saved totals.

Use `POST /api/v1/{kind}/{id}/actions/{action}` for a transition. For example, send `{"expectedVersion":1}` to the prospect's `actions/qualify` to record contact. Then send a new key to `actions/convert` with `{"expectedVersion":2,"title":"Example opportunity","amount":"500.00"}`. Other transitions require their own reason, evidence or domain inputs. The server checks the transition and permission. Success contains the destination path and ID. A conversion can return a different resource.

The common JSON handler returns `data` and `meta.requestId` on success, or `error` with a code, safe message and request ID. Retrying a changed body with the same key or submitting a stale version returns 409. Re-read the record before resolving a conflict. Authentication, report downloads and private attachments have separate handlers. Staff administration, uploads, import review and job operations currently use the application UI.
