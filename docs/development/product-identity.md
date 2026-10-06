# Named employee identity

The platform uses named employee accounts. Each account has one durable actor.
Device sessions use Better Auth's canonical database rows. Login does not create
tenant membership, workspace access, a demo run or a staff/operator role.
Legacy workstation credentials remain a separate realm.

## Configuration and migration

Set `OPS_PRODUCT_AUTH_ENABLED=true` and configure `OPS_AUTH_SECRET` in protected
deployment configuration. Keep the same secret across restarts. It must have at
least 32 characters. There is no enabled-mode fallback secret. Use the same
`OPS_ORIGIN`, `OPS_DATABASE_PATH` and deployment identity for the service and
account commands. HTTPS origins receive Secure cookies. Cookies are HttpOnly
and SameSite=Lax. Product session caching and secondary storage are disabled.

Back up an existing database before enabling identity. The existing online backup
command includes the new tables once present. Authentication migration completes
under the writer lease before the service listens. The generated SQL artifact is
pinned to Better Auth 1.7.7. A fresh migration must match that artifact. The narrow
canonical reader also checks its required columns at startup. Keep the identity
facade, its configured schema and the public restart/revocation tests together
when upgrading the library.

The additive tables retain existing operational records. Disable the product
entry for rollback and retain its identity tables. Do not delete an actor's
directory row: memberships, grants and audit attribution use its stable actor ID.

## Operator commands

Stop the writable service before provisioning or changing accounts. All account
commands acquire the same writer lease. A running service rejects a second
writer. Use the pinned wrapper and load the same local configuration:

```sh
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts create --username station.reader < /protected/location/new-account.json
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts reset --username station.reader < /protected/location/reset-password.json
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts disable --username station.reader
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts enable --username station.reader
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts revoke --username station.reader
```

Create input supplies `name`, `email` and `password` through standard input.
The username comes from the command option. Reset input supplies only `password`.
Use a protected secret input or a temporary file readable only by the operator;
remove temporary secret files after use. Do not pass passwords in command
arguments, tracked files or shell history. Input is bounded to 4 KiB. Passwords
have 12–128 characters. Usernames have 3–30 letters, digits, underscores or dots
and normalize to lowercase. Names have 1–100 characters. Work email is required.
Public signup and email reset delivery are disabled.

Create prints the actor ID needed by existing authorized membership/grant APIs.
The actor remains a valid grant subject while signed out. Duplicate username or
email conflicts reject rather than changing an existing employee's password.
Local reset and disable revoke all device sessions. Revoke keeps the password
and actor. Enable keeps the actor and requires a fresh login; old cookies remain
revoked. Output does not include passwords, password hashes or session tokens.

The CLI binds a new store to its deployment identity. It cannot convert a shared
store into a dedicated customer store. A partially provisioned library account
without an actor directory cannot sign in. Resolve that account explicitly rather
than treating another create command as an implicit password reset.

## Runtime contract

The only live authentication endpoints are username sign-in, session retrieval
and sign-out. The product session facade exposes `userId`, `actorId`, `name`,
`username`, expiry and a CSRF value. Browser responses never expose a bearer
token, credential account or password hash. Sign-out verifies canonical deletion
before reporting success. Invalid usernames/passwords use one generic error.

Mutation endpoints require the configured origin. Login has a persistent limit
of five requests in fifteen minutes per peer address. The service overwrites the
internal peer header from the socket; client-supplied forwarded addresses cannot
bypass admission. A reverse proxy therefore shares its peer bucket initially.
Record a trusted proxy policy before exposing richer public account flows.
Authentication request bodies are bounded to 4 KiB.

Operational modules use `ProductIdentity.admit` at the HTTP boundary and
`assertCurrent` at current-authority boundaries. The retained handle is internal.
The facade checks the same canonical session, expiry, directory mapping and
account status. It returns an actor with `staff: 0`. Modules then apply current
tenant/workspace/resource policy. A product cookie cannot select a legacy actor,
and an anonymous cookie cannot open product APIs. The existing operational CSRF,
stream, receipt and scanner protection paths retain their own checks.

Runtime auth uses single-row operations on the existing SQLite connection with
asynchronous multi-statement transactions disabled. Account lifecycle uses
synchronous transactions offline. Revisit this ownership contract before adding
live signup, account administration or OAuth/OIDC flows.

Public proof lives in the product identity API and lifecycle tests. It includes
multiple devices, logout, recovery, disable/enable/revoke, writer contention,
grant subjects, realm isolation, durable rate limits, bounded uploads and abrupt
process restart. It does not establish named-user scanner or command acceptance.
