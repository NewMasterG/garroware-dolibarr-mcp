# GarroWare Dolibarr MCP — Controlled read/write profile

Maintained fork of [digitalfactorysn/mcp-dolibarr](https://github.com/digitalfactorysn/mcp-dolibarr) (MIT). Target: Dolibarr 24.0.3. This is a staged security-focused integration, **not an authorization to deploy**.

## Current guarantees and limits

- Production ceiling: **25 read + 13 controlled write tools**. The explicit environment allowlist can only narrow it. Read-only is the default.
- `MCP_READ_ONLY=1` blocks all REST writes. Opt in with `MCP_READ_ONLY=0` and `MCP_CONTROLLED_WRITE=1`; only exact approved POST/PUT routes are then permitted. DELETE, PATCH, validation, payment, emailing and administrative operations remain blocked.
- `MCP_STRICT_ARGS=1` rejects missing required fields, unknown top-level fields, invalid enumerations and basic type errors. This is **not** complete recursive JSON Schema validation; complex nested schemas require follow-up work.
- `MCP_SAFE_FILTERS_ONLY=1` removes user-controlled `sqlfilters` and `sortfield` arguments. Internal project/task filtering uses numeric IDs.
- Invoice `status` now accepts `draft | unpaid | paid | cancelled`, matching the Dolibarr 24 REST API.
- Third-party creation and REST errors no longer echo raw business payloads into logs.
- The upstream root-password SSH deployment workflow has been removed on the GarroWare branch.
- Controlled writes use separate, scalar-only schemas and narrow payloads. Draft invoice/proposal creation and line addition use Dolibarr 24.0.3 REST contracts; line addition requires a fresh confirmed draft read. Explicit price, VAT and product/service type are required. No Senegal-specific VAT defaults or hard-coded author IDs are used.
- Readback distinguishes acknowledged from verified writes. An uncertain write must never be retried automatically. There is no durable idempotency, transactional locking across external writers, or guarantee that custom Dolibarr triggers are side-effect-free.
- **Not yet guaranteed:** completeness of financial KPI tools, all optional module responses, live CRUD integration, external ChatGPT authentication compatibility, correctness of other upstream workflows.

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
5. The example Caddy listener is **localhost-only** and only suitable for a private, trusted tunnel to a local port. An authenticating Caddy proxy **must never** be exposed directly to the Internet.
6. Verify session creation, tool discovery (25 in read-only mode or 38 with the complete controlled profile), negative authorization tests, reads on fixtures, and individually test writes on disposable business records before routine use. Compare readbacks with Dolibarr UI.

The integration does **not** add OAuth. ChatGPT's acceptance of a raw Bearer-only MCP endpoint must be verified in the specific account; use a suitably secured transport or identity layer rather than publicly exposing an authentication-injecting proxy.

## Controlled operations and exclusions

Controlled writes: create/update third parties, create contacts, create/update products/services, create draft customer invoices and proposals, add a line to either draft, create/update projects and tasks. No arbitrary fields, record deletion, document validation, invoice payments, email, PDF generation, stock movements, bank reconciliation, user administration or supplier-invoice writes. Existing document lines cannot be modified or removed in this profile. The remaining upstream tools are intentionally unavailable.

## Upstream and maintenance

Keep `master` tracking upstream until changes are reviewed. Develop on `garroware/hardening`, submit PRs, and retain the upstream copyright/attribution. Do not copy VPS secrets into Git.
