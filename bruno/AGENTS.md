# Bruno Rules

## Folders
- Bruno collection uses YAML `*.yml`.
- One folder per route group, e.g. `auth/`, `business/`, `items/`, `permissions/`, `product/`, `user/`, `xendit/`.
- Each route folder needs `folder.yml`:

  ```yml
  info:
    name: auth
    type: folder
    seq: 1
  request:
    auth: inherit
  ```

## Files
- Request filename: `method-endpoint.yml`.
- `method` lowercase: `get`, `post`, `patch`, `delete`.
- `endpoint` describes path segments; avoid `index`.
- No `_1`, `_2`; use specific name like `patch-business-branch.yml`.
- Examples: `get-clients.yml`, `post-login.yml`, `get-id-pdf.yml`.

## Request Content
- Use `{{baseURL}}`.
- Prefer `auth: inherit`; shared auth lives in `opencollection.yml` (bearer token + `x-api-key`).
- `info.name` short action label: `login`, `archive user`, `user by id`, `list businesses`, `update branch`, `delete role`.
- No numeric suffix in `info.name`.
- Keep `info.seq` stable; avoid noisy reorder.

Example:

```yml
info:
  name: login
  type: http
  seq: 1
http:
  method: POST
  url: "{{baseURL}}/auth/login"
  auth: inherit
```
