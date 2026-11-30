# NestJS boilerplate

Authentication, basic user management, roles, permissions, consent, and private profile pictures. The Nest architecture and implementation patterns reference `/Users/psyxph/Developer/pos/api` only; business modules, branch scope, sales, finance, inventory, payments, and POS integrations are excluded. The existing Node boilerplate implements the same [HTTP contract](API_CONTRACT.md) independently.

## Setup

Use Node.js 24+ and npm. Provision PostgreSQL, Redis, SMTP, and MinIO, then:

```sh
npm install
cp .env.example .env
openssl rand -hex 32
npm run prisma:generate
```

Set a unique `JWT_SECRET`, database/Redis connections, SMTP and mail-link settings, CORS origins, and MinIO credentials in `.env`. Create the private `MINIO_PROFILE_PICTURE_BUCKET`. `MINIO_ENDPOINT` is reachable by the API; `MINIO_PUBLIC_ENDPOINT` is the address clients can use for signed downloads. Both default ports and bucket names are documented in the environment example. `API_KEY` optionally enables the POS-style application header guard; leave it blank to disable it.

The repository's AGENTS.md reserves migration creation and execution for the owner. This project supplies the Prisma schema without migrations. Have the owner initialize the persistent database using their migration process before starting or seeding. The automated test runner uses `prisma db push` only against its own disposable test database.

```sh
npm run seed:admin
npm run start:dev
# production
npm run build
npm run start:prod
```

The seed requires `DATABASE_URL`, `ADMIN_EMAIL`, and a strong `ADMIN_PASSWORD`. It creates a verified, active system administrator without forcing an initial password change. Re-running it preserves an existing eligible administrator and rejects account conflicts. No default credentials or filled environment files are included.

## Structure

- `src/auth`: web/mobile auth, recovery, Passport local/JWT/refresh strategies, guards/decorators, SMTP delivery.
- `src/users`: basic accounts, own profiles, archive/restore, consent and picture workflows.
- `src/permissions`: roles, memberships, direct grants, live authorization and discovered permission catalog.
- `src/prisma`, `src/core`, `src/minio`, `src/common`: global Prisma client, Redis, object storage, validation, safe errors and transaction helpers.
- `prisma/schema.prisma`, `prisma/seed`: basic account persistence and idempotent admin seed.
- `test`: HTTP e2e checks; focused Jest tests live alongside source.

Reusable database methods accept a supplied transaction and pass it to helpers; multi-write operations are atomic. Redis/storage/SMTP effects occur outside database transaction callbacks. Uploads use unique keys and compensate failed database writes without overwriting an existing picture. Credential versions prevent old access tokens returning after password reset or archive/restore. Mobile refresh rotation uses atomic Redis compare-and-set.

## Clients

React: set `VITE_API_BASE_URL=http://localhost:3001/api`. Next: set server-only `API_BASE_URL=http://localhost:3001/api` and `APP_ORIGIN` to its browser origin. Set `CORS_ORIGINS` to both exact client origins. If the optional application key is enabled, set `VITE_API_KEY` for React and server-only `API_KEY` for Next. The React value is visible in browser requests; it is an application identifier and does not replace user authentication or permissions.

Next uses canonical login/refresh/logout and forwards upstream refresh cookies server-side; no `/auth/token/*` endpoints exist. The auth client copies keep their POS management behavior and receipt-admin color scheme. Plain client boilerplates and source references are unchanged.

## Verification

```sh
npm run typecheck
npm test
npm run test:services
```

`test:services` independently provisions disposable PostgreSQL, Redis, Mailpit, and MinIO, initializes only that test schema, builds the API, runs Jest e2e checks, and cleans up its containers. It requires Docker and never migrates a persistent database. `npm run test:contracts` additionally requires the sibling Node project and runs the shared HTTP comparison there. For both clients against both APIs, build the Next auth client first, install Playwright Chromium from the React auth client, then run `npm run test:services -- --parity --clients` in the Node project. No linter is run automatically.

The root, source, Prisma, and Bruno AGENTS.md files were copied unchanged from the POS API; those files contain no UI-design instructions to remove.

See [Logging, activity history, and monitoring](./OBSERVABILITY.md) for endpoints, audit guarantees, schema rollout, collection, retention, and alerts.
