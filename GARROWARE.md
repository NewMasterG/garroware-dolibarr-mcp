# GarroWare Dolibarr MCP · Dolibarr 24.0.4

Sul branch `garroware/full-operations` il [profilo Full Operations](FULL_OPERATIONS.md) aggiunge un catalogo di operazioni REST autorizzabili singolarmente. Le istruzioni sotto descrivono il profilo base, ancora predefinito.

## Profilo base

Maintained fork of [digitalfactorysn/mcp-dolibarr](https://github.com/digitalfactorysn/mcp-dolibarr) (MIT). Target: Dolibarr 24.0.4. This is a staged security-focused integration, **not an authorization to deploy**.

## Current guarantees and limits

- Production ceiling: **25 read + 13 controlled write tools**. The explicit environment allowlist can only narrow it. Read-only is the default.
- `MCP_READ_ONLY=1` blocks all REST writes. Opt in with `MCP_READ_ONLY=0` and `MCP_CONTROLLED_WRITE=1`; only exact approved POST/PUT routes are then permitted. DELETE, PATCH, validation, payment, emailing and administrative operations remain blocked.
- `MCP_STRICT_ARGS=1` rejects missing required fields, unknown top-level fields, invalid enumerations and basic type errors. This is **not** complete recursive JSON Schema validation; complex nested schemas require follow-up work.
- `MCP_SAFE_FILTERS_ONLY=1` removes user-controlled `sqlfilters` and `sortfield` arguments. Internal project/task filtering uses numeric IDs.
- Invoice `status` now accepts `draft | unpaid | paid | cancelled`, matching the Dolibarr 24 REST API.
- Third-party creation and REST errors no longer echo raw business payloads into logs.
- The upstream root-password SSH deployment workflow has been removed on the GarroWare branch.
- Controlled writes use separate, scalar-only schemas and narrow payloads. Draft invoice/proposal creation and line addition use Dolibarr 24.0.4 REST contracts; line addition requires a fresh confirmed draft read. Explicit price, VAT and product/service type are required. No Senegal-specific VAT defaults or hard-coded author IDs are used.
- Readback distinguishes acknowledged from verified writes. An uncertain write must never be retried automatically. There is no durable idempotency, transactional locking across external writers, or guarantee that custom Dolibarr triggers are side-effect-free.
- **Not yet guaranteed:** completeness of financial KPI tools, all optional module responses, live CRUD integration, live ChatGPT authentication interoperability, correctness of other upstream workflows.

## Local validation

```bash
npm ci
npm run typecheck
npm test
npm run build
npm audit --omit=dev --audit-level=high
```

These commands run in GitHub Actions on feature branches; they do not prove compatibility against the user's live instance.

## Deployment preparation (not executed)

1. Create a dedicated Dolibarr API identity with read and necessary create/update rights for the selected modules only; revoke deletion, banking, payment, validation, user-management and configuration permissions wherever separately configurable.
2. Set the environment variables from `deploy/.env.example` in Dockhand (Git stack, branch `garroware/hardening`, Compose path `deploy/compose.yaml`), or copy it to `deploy/.env`. Replace placeholders; generate a token using `openssl rand -hex 16` for 32 hex characters (128 bits), or `openssl rand -hex 32` for 64 characters. Protect any local file with `chmod 600`. Compose does not require a separate `env_file`; the UI can supply interpolation values.
3. Check that the existing VPS architecture, port 13100, Docker networks, DNS, authentication scheme and the actual Dolibarr API URL match the host.
4. Only after explicit authorization: run `docker compose --env-file .env -f compose.yaml config` and `docker compose --env-file .env -f compose.yaml up -d --build` from the `deploy` directory.
5. For public ChatGPT access use the OAuth configuration below. The optional localhost-only token-injecting proxy is not suitable for public exposure.
6. Verify session creation, tool discovery (25 in read-only mode or 38 with the complete controlled profile), negative authorization tests, reads on fixtures, and individually test writes on disposable business records before routine use. Compare readbacks with Dolibarr UI.

## ChatGPT OAuth (single owner)

Set these additional variables in Dockhand:
```dotenv
MCP_OAUTH_PUBLIC_URL=https://YOUR-DOLIBARR-HOST/mcp
MCP_OAUTH_APPROVAL_TOKEN=REPLACE_WITH_SEPARATE_RANDOM_SECRET
```
Generate the approval secret locally using `openssl rand -hex 32`. Keep the existing MCP API token and Dolibarr API key separate. Never commit any of them.

For the existing Dolibarr HTTPS virtual host, replace the MCP-only route with this matcher and retain the existing Dolibarr fallback:
```caddyfile
@dolibarrMcp path /mcp /mcp/oauth/* /.well-known/oauth-protected-resource/mcp /.well-known/oauth-authorization-server/mcp /.well-known/oauth-protected-resource /.well-known/oauth-authorization-server
handle @dolibarrMcp {
    reverse_proxy garroware-dolibarr-mcp:3100 {
        header_up Host 127.0.0.1:3100
        flush_interval -1
    }
}
```
Do not inject an Authorization header. Validate/reload Caddy, rebuild the stack, then check both discovery endpoints return JSON and unauthenticated /mcp returns 401 with a Bearer challenge. In ChatGPT create an OAuth custom connector using the public /mcp URL, leaving client credentials empty for dynamic registration. Enter the approval secret only on your own HTTPS authorization page.

OAuth uses authorization code + S256 PKCE, ChatGPT HTTPS callback allowlisting, resource validation, one-time codes, hashed opaque access/refresh tokens (1h/30d), refresh rotation, and revocation. An existing MCP session is bound to the authenticated grant family. The named oauth-state volume persists credentials across container recreation; use one server process per volume. The single dolibarr scope grants the configured tool allowlist; it is not per-user or per-tool authorization. Only dynamic registration is supported, capped at 500 clients; live ChatGPT interoperability still requires testing. Rotating the approval secret does not revoke existing grants; for complete revocation stop the stack, remove only its OAuth state volume, rotate secrets as needed and recreate/reconnect. No additional service or database is required.

## Controlled operations and exclusions

Controlled writes: create/update third parties, create contacts, create/update products/services, create draft customer invoices and proposals, add a line to either draft, create/update projects and tasks. No arbitrary fields, record deletion, document validation, invoice payments, email, PDF generation, stock movements, bank reconciliation, user administration or supplier-invoice writes. Existing document lines cannot be modified or removed in this profile. The remaining upstream tools are intentionally unavailable.

## Upstream and maintenance

Keep `master` tracking upstream until changes are reviewed. Develop on `garroware/hardening`, submit PRs, and retain the upstream copyright/attribution. Do not copy VPS secrets into Git.
