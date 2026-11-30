# Logging, activity history, and monitoring

Every request receives a new UUID in `x-request-id` and the compatible `x-trace-id` header; incoming IDs are not trusted. CORS exposes both headers. One completion record covers successful reads, early middleware rejections, validation, missing routes, and disconnected clients (`499`). Logs include a timestamp, request ID, method, normalized route, status, elapsed milliseconds, and verified actor when available. Unmatched/early requests use `/unmatched`; raw URLs, query strings, bodies, cookies, and credentials are excluded. Unexpected exceptions produce one additional safe error record with source stack locations, excluding exception messages, causes, SQL, and vendor metadata.

`LOG_LEVEL` controls structured JSON output. Accepted values: `debug`, `log` (default), `warn`, `error`, `fatal`, `silent`. Use the request ID to join completion logs, error logs, and persisted activity. The async operation context carries correlation and verified actors through service calls. For a queue or webhook integration, validate incoming envelopes and use `runWithContext({ requestId, actorId }, callback)` at the trusted consumer boundary. Authenticate the actor again where appropriate. Do not populate actor IDs from unsigned claims or arbitrary queue payloads. There are currently no jobs, websockets, bulk APIs, financial operations, or tenant/branch models to instrument.

## HTTP endpoints

| Endpoint                      | Access                                                         | Behavior                                                                                                               |
| ----------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health/live`        | Public; bypasses API key                                       | Process responds with `{ "status": "ok" }`.                                                                            |
| `GET /api/health/ready`       | Public; bypasses API key                                       | Checks PostgreSQL and Redis; 200 `ok` or 503 `unavailable`. No dependency details.                                     |
| `GET /api/monitoring/health`  | Active, verified system administrator and API key when enabled | Named dependency statuses `up`, `down`, or `disabled`; 503 when a required check fails.                                |
| `GET /api/monitoring/metrics` | Active, verified system administrator and API key when enabled | Prometheus request counters, duration histogram, process uptime/RSS/CPU/event-loop delay, and dependency availability. |
| `GET /api/activity`           | Active, verified system administrator and API key when enabled | Paginated, append-only business and security history.                                                                  |

History returns `{ items, total, page, pageSize }`, newest first with an ID tie-breaker. Filters: `actor`, `action`, `entity`, `from`, `to`, `page` (default 1), `pageSize` (default 25, maximum 100). Dates must be UTC ISO timestamps such as `2026-10-25T00:00:00Z`; the range is inclusive. Reversed ranges, malformed values, unknown filters, and arrays are rejected. Filters are applied only after administrator authorization and cannot grant access. This single-organization boilerplate intentionally restricts all history, including unscoped security events, to administrators. Introducing tenants requires verified scope on every audit write and read before opening history to scoped roles.

Probe checks have a two-second response deadline. PostgreSQL and Redis are required by the existing authentication flows. The check abstraction supports explicitly disabled optional dependencies; it never treats them as healthy enabled services. SMTP and object storage are external effects, outside readiness checks. Metrics use route templates and bounded methods/statuses, never user/record/request IDs. Duration buckets are 5ms, 25ms, 100ms, 500ms, 1s, 5s, 15s, and infinity. Metrics are per process and reset on restart. Keep scraping modest (for example, every 30 seconds), since metrics also probe dependencies. A collector must use a valid admin session plus API key, or an internal gateway that authenticates and manages that session; do not expose diagnostics publicly.

## Audit behavior and transactions

`ActivityLog` records actor ID/kind, action, entity/identifier, timestamp, request ID, outcome, and allowlisted changes. Actor IDs have no foreign key to users, so deletion and archiving preserve attribution. No credential values, token material, emails, arbitrary profile values, or request bodies are copied into audit changes. User edits record changed field names, including a synthetic `credentials` marker when an administrator replaces a password; permission/role assignments record validated grant and membership IDs. Outcomes distinguish `success`, `rejected`, and `failure`.

Existing user creation/update/deletion/archive/restore, profile changes, terms acceptance, credentials, email-token changes, refresh sessions, and role/permission mutations write audit entries inside the same database transaction. Callers must reuse the transaction audit capability. An audit insert failure aborts the entire business operation; no best-effort fallback is allowed for database mutations. Invalid/expired token operations never generate successful activity. Security transport rejections (401/403/429) are persisted separately; if their audit insert fails, the rejection still returns safely and a correlated technical error reports the persistence failure.

Email delivery and Redis mobile-session operations execute outside database transaction callbacks and record actual outcomes separately. A mobile rotation or revocation must acknowledge success before generating a successful event. If auditing a newly issued mobile session fails, compare-and-delete revokes only that token. A session issuance event describes the session state change, not guaranteed delivery of the HTTP response. Delivery audit failure can occur after an email has been sent: do not retry blindly. These effects are not an atomic distributed transaction. Before introducing guaranteed cross-system delivery or automatic retries, implement an outbox and provider idempotency keys. Do not move network effects into Prisma callbacks.

## Deployment, collection, retention, and alerts

The Prisma schema includes `ActivityLog`. The repository owner must create, review, and deploy the migration before running the updated server, then regenerate Prisma clients. No migration files are included in this change. Test-service scripts use `prisma db push` only against newly provisioned disposable databases.

Use a migration/maintenance database role separate from the runtime role. Grant the runtime role only `SELECT` and `INSERT` on `"ActivityLog"`, plus the privileges required by other application tables; revoke `UPDATE`, `DELETE`, and `TRUNCATE` for this table. Do not make the runtime role its owner or a superuser. Application code exposes no history update or delete route. Back up audit data and test restoration.

Ship stdout JSON using the deployment's log agent (for example, Fluent Bit) to searchable storage such as Loki or OpenSearch. Index service/environment, timestamp, level, route/status, and request ID; treat actor IDs as protected personal data. Restrict log search and audit export to operations/security administrators, encrypt storage and transport, and review access regularly. Console output alone does not configure collection or monitoring.

Operational defaults to configure in deployment: retain searchable technical logs for 30 days and audit history for 365 days; use an approved maintenance role for time-based audit deletion, with legal holds and access review handled by the owner. Retention is an operational policy, not an application deletion job. Set index lifecycle/TTL rules, backups, and storage alerts explicitly.

Configure alerts in the monitoring system for readiness failure for 1 minute, 5xx ratio over 5% for 5 minutes (exclude probes), p95 request duration over 1 second for 10 minutes, sustained RSS near the container memory limit, unexpected restarts, and `Security audit persistence failed` / `security.audit.failed`. Review thresholds against real traffic. Example PromQL:

```promql
sum(rate(http_requests_total{status=~"5..",route!~".*health.*"}[5m]))
/ clamp_min(sum(rate(http_requests_total{route!~".*health.*"}[5m])), 0.001) > 0.05
```

```promql
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m]))) > 1
```

Enable authenticated scrapes and central log shipping in the deployment platform; neither an external collector nor an alert destination is provisioned by this repository.

## Verification

Run `npm run typecheck`, `npm test`, and `npm run test:services` from this backend directory. The service suite provisions disposable PostgreSQL, Redis, Mailpit, and MinIO instances. From the Express backend, `npm run test:services -- --parity` also verifies Nest API compatibility. That runner accepts Vitest arguments after a second `--` to target individual suites during diagnosis.
