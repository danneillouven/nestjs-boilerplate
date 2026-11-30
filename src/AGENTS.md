# Source Rules

## Structure
Application code lives here. Feature folders own module/service/controller. Shared code: `common/`, `core/`, `prisma/`. DTOs in `dto/`, guards in `guards/`, decorators in `decorators/`.

## Style
TypeScript, NestJS patterns. 4-space indent, semicolons, single quotes. Classes PascalCase. Methods/vars camelCase. Use kebab-case only where framework expects it. Do not auto-run/enforce lint unless asked; format manually when needed.

## Money
POS API request/response money = whole currency units. DB money = cents. Before Prisma write: whole -> cents. Before API return: cents -> whole. Use `src/common/utils/money.util.ts`. Do not make client send cents for POS product, item, transaction, payment amounts. Fields already named `*Cents` (e.g. `PriceCents`) already cents; do not convert again.

## Database Transactions
Every logical service operation containing multiple dependent database writes must be atomic. Include reads that determine those writes in the same transaction. Use `runInTransaction` from `common/utils/transaction.util.ts` or an equivalent existing transaction boundary. Single Prisma mutations (including nested writes) are already atomic; read-only methods and services without database writes do not need an explicit transaction.

Every reusable database-backed service method, including reads and authorization lookups, must accept an optional `tx?: Prisma.TransactionClient` (a trailing parameter or an existing options property), reuse it when supplied, and pass it to every database helper or service call in the operation. Reads with a supplied transaction must bypass Redis and in-memory caches and must not cache uncommitted results. Never open an independent transaction inside a supplied transaction or fall back to the root Prisma client for database queries within one. Private helpers used exclusively within an existing transaction may require its client. Pure utilities and external-only methods do not need `tx`. Split mixed workflows into transaction-aware database helpers and external orchestration methods; orchestration such as session issuance, signed URL generation, and mobile bulk sync must not pretend external effects are transactional. The outer caller must choose the isolation level required by the composed operations (finance balance corrections require Serializable). Let errors propagate out of the callback so Prisma rolls back the operation. Keep transaction control in services; never expose transaction clients as HTTP parameters.

Cache invalidation, realtime publication, and external payment/storage calls must occur outside database transaction callbacks. A method receiving `tx` must leave post-commit effects to the caller, which owns the commit. Run those effects only after a successful outer commit. Database rollback cannot undo Redis, MinIO, Xendit, or network operations; workflows needing cross-system consistency require explicit idempotency, compensation, or an outbox. Mobile sync intentionally commits each sale independently.

Add regression tests for multi-write changes: a later failure must reject the operation without committing earlier writes; supplied transaction clients must be reused; post-commit effects must not execute before commit or after rollback.

## Prisma Errors
Use the shared `common/utils/prisma-error.util.ts` translator for Prisma failures. The global Prisma exception filter covers uncaught HTTP errors; code that catches errors into mobile sync results, websocket acknowledgements, or other response values must translate them explicitly. Preserve business `HttpException`s and custom domain messages. Return readable messages and appropriate HTTP statuses for documented runtime codes, with a safe generic fallback for unknown codes. Never expose raw Prisma messages, SQL, credentials, or database metadata to users. Log original errors server-side and test mappings, fallbacks, and each response transport.
