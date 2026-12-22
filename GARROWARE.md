# GarroWare Dolibarr MCP — Phase 1 (read-only)

Maintained fork of [digitalfactorysn/mcp-dolibarr](https://github.com/digitalfactorysn/mcp-dolibarr) (MIT). Target: Dolibarr 24.0.3. This is a staged security-focused integration, **not an authorization to deploy**.

## Current guarantees and limits

- Deployment configuration requires an **explicit allowlist of 25 tools** and publishes no write tools.
- `MCP_READ_ONLY=1` blocks POST/PUT/PATCH/DELETE at the centralized Dolibarr API client, independently of tool names.
- `MCP_STRICT_ARGS=1` rejects missing required fields, unknown top-level fields, invalid enumerations and basic type errors. This is **not** complete recursive JSON Schema validation; complex nested schemas require follow-up work.
- `MCP_SAFE_FILTERS_ONLY=1` removes user-controlled `sqlfilters` and `sortfield` arguments. Internal project/task filtering uses numeric IDs.
- Invoice `status` now accepts `draft | unpaid | paid | cancelled`, matching the Dolibarr 24 REST API.
- Third-party creation and REST errors no longer echo raw business payloads into logs.
- The upstream root-password SSH deployment workflow has been removed on the GarroWare branch.
- **Not yet guaranteed:** completeness of financial KPI tools, all optional module responses, the behavior of each read tool against a live Dolibarr instance, recursive schema checking, external ChatGPT authentication compatibility, correctness of all upstream write workflows.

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

1. Create a dedicated Dolibarr API identity with **read-only** rights for exactly the required modules; revoke all banking, payment, user-management and configuration permissions.
2. Copy `deploy/.env.example` to `deploy/.env`; replace all placeholder values, generate the MCP token with `openssl rand -hex 32`, and protect the file with `chmod 600`.
3. Check that the existing VPS architecture, port 13100, Docker networks, DNS, authentication scheme and the actual Dolibarr API URL match the host.
4. Only after explicit authorization: run `docker compose --env-file .env -f compose.yaml config` and `docker compose --env-file .env -f compose.yaml up -d --build` from the `deploy` directory.
5. The example Caddy listener is **localhost-only** and only suitable for a private, trusted tunnel to a local port. An authenticating Caddy proxy **must never** be exposed directly to the Internet.
6. Verify session creation, tool discovery (exactly 25), negative authorization tests, reads on fixtures, and comparison with Dolibarr UI before trusting financial results.

The integration does **not** add OAuth. ChatGPT's acceptance of a raw Bearer-only MCP endpoint must be verified in the specific account; use a suitably secured transport or identity layer rather than publicly exposing an authentication-injecting proxy.

## Explicitly out of scope for Phase 1

Draft invoices, customer creation, quotes, payment recording, validation, PDF generation, email sending, deletion, taxes, bank reconciliation and administration are not enabled. The upstream 291+ tools are intentionally **not** available by default.

## Upstream and maintenance

Keep `master` tracking upstream until changes are reviewed. Develop on `garroware/hardening`, submit PRs, and retain the upstream copyright/attribution. Do not copy VPS secrets into Git.
