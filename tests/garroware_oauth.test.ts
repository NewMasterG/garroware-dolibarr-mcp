import express from "express";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { installOAuth, validRedirect } from "../src/security/oauth.js";

describe("GarroWare OAuth", () => {
  it("allows only exact ChatGPT HTTPS callbacks", () => {
    expect(validRedirect("https://chatgpt.com/connector_platform_oauth_redirect")).toBe(true);
    expect(validRedirect("https://chatgpt.com/connector/oauth/abc-123")).toBe(true);
    for (const uri of ["http://chatgpt.com/connector_platform_oauth_redirect", "https://chatgpt.com.evil.example/connector_platform_oauth_redirect", "https://chatgpt.com/connector_platform_oauth_redirect?x=y", "https://chatgpt.com/other"]) expect(validRedirect(uri)).toBe(false);
  });

  it("enforces PKCE, resource, approval, one-time codes, rotation, persistence and revocation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-oauth-"));
    const resource = "https://erp.example.com/mcp";
    const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
    const approval = randomBytes(32).toString("hex");
    const config = { publicUrl: resource, approvalToken: approval, stateFile: join(dir, "state.json") };
    const app = express();
    app.use(express.json());
    const limit: express.RequestHandler = (_req, _res, next) => next();
    const oauth = installOAuth(app, limit, config);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const root = base + "/mcp/oauth";
    const post = (path: string, values: Record<string, string>, origin?: string) => fetch(root + path, { method: "POST", headers: origin ? {Origin: origin} : undefined, body: new URLSearchParams(values), redirect: "manual" });
    const register = (uri: string) => fetch(root + "/register", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({redirect_uris:[uri],token_endpoint_auth_method:"none"}) });
    try {
      expect(oauth.challenge).toContain(resource.replace("/mcp", "/.well-known/oauth-protected-resource/mcp"));
      expect((await (await fetch(base+"/.well-known/oauth-protected-resource/mcp")).json()).resource).toBe(resource);
      expect((await (await fetch(base+"/.well-known/oauth-authorization-server/mcp")).json()).code_challenge_methods_supported).toEqual(["S256"]);
      expect((await register("https://evil.example/callback")).status).toBe(400);
      const reg = await register(redirect);
      expect(reg.status).toBe(201);
      const {client_id} = await reg.json();
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const query = {client_id,redirect_uri:redirect,response_type:"code",code_challenge_method:"S256",code_challenge:challenge,resource,state:"test-state",scope:"dolibarr"};
      const authorize = (q: Record<string,string>) => fetch(root+"/authorize?"+new URLSearchParams(q));
      expect((await authorize({...query,resource:"https://other.example/mcp"})).status).toBe(400);
      expect((await authorize({...query,code_challenge_method:"plain"})).status).toBe(400);
      const ticket = async () => {
        const res = await authorize(query);
        expect(res.status).toBe(200);
        expect(res.headers.get("referrer-policy")).toBe("strict-origin");
        expect(res.headers.get("content-security-policy")).toContain("form-action 'self' "+redirect);
        return (await res.text()).match(/name="ticket" value="([^"]+)"/)![1];
      };
      expect((await post("/authorize",{ticket:await ticket(),approval:"incorrect"})).status).toBe(403);
      expect((await post("/authorize",{ticket:await ticket(),approval},"https://other.example")).status).toBe(403);
      expect((await post("/authorize",{ticket:await ticket(),approval},"null")).status).toBe(403);
      const approved = await post("/authorize",{ticket:await ticket(),approval},new URL(resource).origin);
      expect(approved.status).toBe(303);
      const callback = new URL(approved.headers.get("location")!);
      expect(callback.searchParams.get("state")).toBe("test-state");
      expect(callback.searchParams.get("iss")).toBe(resource);
      const code = callback.searchParams.get("code")!;
      const grant = {grant_type:"authorization_code",client_id,redirect_uri:redirect,code,code_verifier:verifier,resource};
      expect((await post("/token",{...grant,code_verifier:randomBytes(32).toString("base64url")})).status).toBe(400);
      const exchanged = await post("/token",grant);
      expect(exchanged.status).toBe(200);
      const tokens = await exchanged.json();
      expect((await post("/token",grant)).status).toBe(400);
      const principal = oauth.authenticate(tokens.access_token);
      expect(principal).toMatch(/^oauth:/);
      expect(oauth.authenticate(tokens.refresh_token)).toBeUndefined();
      const refreshGrant = {grant_type:"refresh_token",client_id,refresh_token:tokens.refresh_token,resource};
      const renewed = await post("/token",refreshGrant);
      expect(renewed.status).toBe(200);
      const fresh = await renewed.json();
      expect(oauth.authenticate(tokens.access_token)).toBeUndefined();
      expect(oauth.authenticate(fresh.access_token)).toBe(principal);
      expect((await post("/token",refreshGrant)).status).toBe(400);
      const disk = readFileSync(config.stateFile,"utf8");
      for(const secret of [approval,code,tokens.access_token,tokens.refresh_token,fresh.access_token,fresh.refresh_token]) expect(disk).not.toContain(secret);
      const restarted = installOAuth(express(),limit,config);
      expect(restarted.authenticate(fresh.access_token)).toBe(principal);
      expect((await post("/revoke",{client_id,token:fresh.refresh_token})).status).toBe(200);
      expect(oauth.authenticate(fresh.access_token)).toBeUndefined();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir,{recursive:true,force:true});
    }
  });
});
