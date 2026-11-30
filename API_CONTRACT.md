# Shared API contract

`nodejs-boilerplate` and `nestjs-boilerplate` implement this same HTTP surface. All paths have the `/api` prefix. `API_KEY`, when configured, additionally requires `x-api-key`. Browser login/refresh/logout require an exact allowed `Origin`; mobile endpoints use explicit device-bound refresh tokens.

## Authentication

| Method | Path | Body / input | Success |
| --- | --- | --- | --- |
| POST | `/auth/login` | `{username,password}`; email, username, or mobile identifier | 200 `{token}` + HTTP-only `refreshToken` cookie |
| POST | `/auth/refresh` | `{}` + refresh cookie | 200 `{token}` + rotated refresh cookie |
| POST | `/auth/logout` | `{}` + optional refresh cookie | 200 `{message:"Logged out successfully"}` + cleared cookie |
| POST | `/auth/mobile/login` | `{Username,Password,DeviceId}` | 200 mobile session below |
| POST | `/auth/mobile/refresh` | `{DeviceId,RefreshToken}` | 200 rotated mobile session |
| POST | `/auth/mobile/logout` | `{DeviceId,RefreshToken}` | 200 `{message:"Mobile session revoked"}` |
| GET | `/auth/check` | optional bearer | 200 session status below |
| GET | `/auth/profile` | bearer | 200 basic user below |
| POST | `/auth/accept-terms-policy` | bearer + `{}` | 201 `{TermsAcceptedAt,PrivacyAcceptedAt}` ISO timestamps |
| POST | `/auth/change-password` | bearer + `{oldPassword,newPassword,confirmPassword}` | 200 `{message:"Password changed successfully"}` |
| PATCH | `/auth/reset-password/:id` | bearer; `users.update` | 200 `{newPassword}` temporary secret |
| POST | `/auth/register` | `{email,password,display_name?}` | 202 `{verification_required:true}` |
| POST | `/auth/verify-email` | `{token}` | 204 |
| POST | `/auth/verification-email` | `{email}` | 202 `{accepted:true}` |
| POST | `/auth/password/forgot` | `{email}` | 202 `{accepted:true}` |
| POST | `/auth/password/reset` | `{token,new_password}` | 204 |
| PATCH | `/auth/password` | bearer + `{current_password,new_password}` | 204 |

The four `/auth/token/login`, `/auth/token/refresh`, `/auth/token/logout`, and `/auth/token/me` routes are removed and return 404. Next.js uses the canonical cookie routes; it does not require a separate API token transport.

Browser refresh tokens rotate once. Reusing a rotated browser token revokes its replacement family. Logout revokes the cookie's family and is idempotent. Cookies use `Path=/`, HttpOnly, SameSite=Lax in development; production uses Secure and SameSite=Strict. Default access lifetime is 900 seconds and browser refresh lifetime is seven days.

A mobile session is `{userId,accessToken,refreshToken,accessTokenExpiresInSeconds,offlineValidUntil,profile}`. `profile` contains `id,firstName,middleName,lastName,profilePicturePath,isAdmin,permissions,changePassword,isTermsAccepted,isPrivacyAccepted`. Mobile refresh is valid for seven days and rotates atomically in Redis per user/device; wrong-device, expired, or replayed tokens fail. A new login replaces the refresh session for that device. Logout of an older token cannot revoke a newer device session. Offline validity is metadata; server access always requires a valid token and active account.

`/auth/check` without a valid access token returns `{loggedIn:false,isTermsAccepted:false,isPrivacyAccepted:false,routes:[],message}`. A valid session returns `loggedIn:true`, the profile fields above, `email,username,contactNumber,roles,routes,message`; `roles` contains `{id,name,description}`, and `routes` equals effective permission keys. Consent flags are read from current stored timestamps, including after acceptance. Consent is recorded by these endpoints; this template does not add a separate consent page.

## Basic users and profile pictures

| Method | Path | Input / permission | Success |
| --- | --- | --- | --- |
| GET | `/users` | list query; `users.read` | 200 user page |
| POST | `/users` | create/upsert body; `users.create` (and `users.update` for an existing account) | 201 basic user |
| GET | `/users/archived` | list query excluding `roleIds,isActive`; `users.read` | 200 user page |
| GET | `/users/:id` | `users.read` | 200 basic user |
| PATCH | `/users/:id` | partial update body; `users.update` | 200 basic user |
| DELETE | `/users/:id` | `users.delete` | 204 |
| PATCH | `/users/archive/:id` | `users.update` | 204 |
| PATCH | `/users/unarchive/:id` | `users.update` | 204 |
| POST | `/users/upload-profile-picture` | bearer; `auth.update`; multipart field `file`, image MIME, maximum 5 MB | 201 `{message:"Profile picture uploaded successfully",url}` |
| GET | `/users/:id/profile-picture` | `users.read` | 200 `{url:string|null}` |
| GET | `/profiles/me` | bearer | 200 own basic user |
| PATCH | `/profiles/me` | bearer; partial `{FirstName,MiddleName,LastName,ProfilePicturePath}` | 200 own basic user |

Create/upsert: `{Id?,Email,Password?,FirstName,MiddleName?,LastName,ContactNumber?,ProfilePicturePath?,IsActive?,RoleId?,Permissions?,SystemRole?}`. Updates omit `Id` and require at least one editable field. `Password:null` is accepted only during creation/upsert, and an omitted password preserves an existing credential. Managed users are verified immediately and new/supplied temporary passwords require a password change before management access. Public registration requires email verification. Passwords require 8–128 characters with uppercase, lowercase, digit, and symbol. Names are trimmed (first required, middle nullable, last may be empty); optional international contact numbers normalize Philippine `09...` and `639...` forms to `+639...`. Direct avatar edits require an HTTPS URL or null; uploads store private object keys and return one-hour signed URLs.

Basic user: `Id,FirstName,MiddleName,LastName,Username,Email,ContactNumber,ProfilePicturePath,IsActive,CreatedAt,UpdatedAt,EmailVerifiedAt,LastSignInAt,ChangePassword,SystemRole,TermsAcceptedAt,PrivacyAcceptedAt,userRoles,userPermissions`; archived records also include `ArchivedAt`. `userRoles` has `{UserId,RoleId,role:{Id,Name,Description}}`; direct grants have `{Id,UserId,Permission,GrantedByUserId,CreatedAt}`. User/role IDs are UUIDs. No credentials or business/branch data are returned.

User list queries: `page=1,pageSize=10,search?,sortOrder=asc,roleIds?` (comma-separated UUIDs), `isActive?` (`true`/`false`). User pages are `{users,total,page,pageSize,hasMore,nextPage?}`. `nextPage` is omitted on the final page.

Only system administrators can assign `SystemRole:"admin"`. Custom roles are separate. Privilege managers cannot grant privileges above their own or manage protected administrators. Self-disable/delete/demotion and deletion of the last active administrator are rejected. Password changes invalidate prior credentials and refresh sessions; archive/restore preserves consent and surviving assignments, and old tokens remain invalid after restoration.

## Roles and permissions

| Method | Path | Input / permission | Success |
| --- | --- | --- | --- |
| GET | `/permissions` | `target?,targetId?,search?,page=1,pageSize=20,sortOrder=desc`; `permissions.read` | grouped permission page below |
| POST | `/permissions` | assignment below; `permissions.update` | 200 array of saved role/direct permission rows |
| GET | `/permissions/available` | page query; `permissions.read` | 200 page of permission strings |
| GET | `/permissions/roles` | page query; `roles.read` | 200 page of `{id,name,description}` |
| GET | `/permissions/roles/:id` | `roles.read` | 200 `{id,name,description}` or null |
| DELETE | `/permissions/roles/:id` | `roles.delete` | 200 `{Id,Name,Description,CreatedAt,UpdatedAt}` |
| GET | `/permissions/roles/:id/users` | page query; `roles.read` | 200 page of `{UserId,RoleId,user:{Id,Email,FirstName,MiddleName,LastName,IsActive}}` |
| PUT | `/permissions/roles/:id/users` | `{UserIds,Mode?}`; `users.update` | 200 complete resulting membership array |
| GET | `/permissions/users/:id/roles` | page query; `users.read` | 200 page of `{UserId,RoleId,role:{Id,Name,Description,CreatedAt,UpdatedAt}}` |
| PUT | `/permissions/users/:id/roles` | `{RoleIds,Mode?}`; `users.update` | 200 complete resulting membership array |
| GET | `/sample` | public | 200 `{message:"Sample endpoint"}` |

Assignment uses `{Target:"ROLE",TargetId?,Role:{Name,Description?},Permissions}` or `{Target:"USER",TargetId,Permissions}`. Role creation requires a unique name (case-insensitive). `Permissions:[]` clears grants. Membership `Mode` is `replace` (default), `add`, or `remove`; edits are atomic and add/remove preserve unloaded memberships.

Page queries: `page=1,pageSize=10,search?,sortOrder=asc`; maximum page size is 100. These lists return `{items,total,page,pageSize,hasMore,nextPage?}`. `/permissions` returns `{rolePermissions,userPermissions,total,roleTotal,userTotal,page,pageSize,hasMore,nextPage?}`; each category is paginated independently. Role groups contain `{RoleId,role,Permissions}`; user groups contain `{UserId,user,Permissions}`. Every GET list supports pagination and continuation, including empty and final pages; PUT mutation results are complete resulting membership sets.

The basic catalog is `auth.update,users.read,users.create,users.update,users.delete,roles.read,roles.delete,permissions.read,permissions.update`. System admins receive the full catalog; effective permissions combine custom roles and direct grants, with live authorization on the server.

## Errors and framework-specific implementation

Both APIs use `application/problem+json` with `{type,title,status,code,trace_id,instance,detail?,violations?}`. Unsupported fields return 400; invalid values/IDs/query parameters return 422 with normalized `{field,code,message}` violations. Missing/invalid credentials or tokens return 401, denied access 403, missing users/roles 404, conflicts 409, oversized payloads 413, throttling 429 with Retry-After, and required-dependency failures 503. Sensitive values, hashes, and raw database errors are excluded.

NestJS follows the POS module/controller/service, DTO, Passport strategies, guards/decorators, Prisma transaction, Redis, metadata-discovered permission catalog, MinIO, and shared Prisma error translation patterns. It is not an Express-boilerplate wrapper. The two templates retain their own database models and password/token implementations (Node: Argon2id/Ed25519; Nest: bcrypt/Passport/JWT, with tagged SHA-256 prehashing above bcrypt’s 72-byte input limit). Their tokens/databases are not interchangeable. This document is the common basic-account contract, not the complete POS business API: it deliberately retains the boilerplate's registration/recovery/profile extensions, UUID IDs, system account level, stronger password policy, cookie-origin checks, refresh rotation, and error format.

Run `npm run test:services -- --parity` in the Node project with both boilerplates installed to compare real HTTP responses, including route removal, validation, permission checks, pagination, consent, SMTP, Redis device rotation, MinIO signed retrieval, and rollback. The test normalizes generated IDs, timestamps, and signed tokens/URLs; it compares the remaining response bodies and statuses. Add `--clients` to also run React and Next against each API. Test services are disposable, use random loopback ports, and are cleaned up automatically. No POS/reference files or running application databases are modified.

## Activity history and monitoring

See [the observability contract](./OBSERVABILITY.md#http-endpoints) for request correlation headers, public probes, administrator-only activity history, metrics, and dependency diagnostics.
