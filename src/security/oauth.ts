// GarroWare single-owner OAuth: authorization code + S256 PKCE, adapted from GarroKal.
// Persistent, hashed opaque tokens. One process per state directory.
import express, { type Express, type Request, type Response, type RequestHandler } from "express";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const SCOPE="dolibarr", ACCESS=3600, REFRESH=30*86400, CODE=300;
const hash=(v:string)=>createHash("sha256").update(v).digest("hex");
const random=()=>randomBytes(32).toString("base64url");
const now=()=>Math.floor(Date.now()/1000);
const str=(v:unknown)=>typeof v==="string"&&v.length<=2048?v:"";
const equal=(a:string,b:string)=>timingSafeEqual(Buffer.from(hash(a),"hex"),Buffer.from(hash(b),"hex"));
const pkce=(v:string)=>createHash("sha256").update(v).digest("base64url");
type Client={redirects:string[]};
type Grant={client:string;redirect:string;challenge:string;state:string;exp:number};
type Token={client:string;kind:"access"|"refresh";exp:number;family:string};
type Data={resource:string;clients:Record<string,Client>;codes:Record<string,Grant>;tokens:Record<string,Token>};

export function validRedirect(value:string):boolean {
  try {
    const u=new URL(value);
    return u.protocol==="https:"&&u.hostname==="chatgpt.com"&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&
      (u.pathname==="/connector_platform_oauth_redirect"||/^\/connector\/oauth\/[A-Za-z0-9_-]{1,256}$/.test(u.pathname));
  } catch {return false;}
}
export function installOAuth(app:Express,limit:RequestHandler,config:{publicUrl:string;approvalToken:string;stateFile:string}) {
  const u=new URL(config.publicUrl);
  if(u.protocol!=="https:"||u.pathname!=="/mcp"||u.search||u.hash||u.username||u.password||config.approvalToken.length<32)
    throw new Error("OAuth requires HTTPS /mcp and an approval token of at least 32 characters");
  const resource=u.href,base=u.origin,root="/mcp/oauth",pr="/.well-known/oauth-protected-resource",as="/.well-known/oauth-authorization-server";
  const file=config.stateFile;
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  let data:Data={resource,clients:{},codes:{},tokens:{}};
  if(existsSync(file)){
    const loaded=JSON.parse(readFileSync(file,"utf8")) as Data;
    if(loaded.resource!==resource||!loaded.clients||!loaded.codes||!loaded.tokens)throw new Error("OAuth state invalid or belongs to a different resource");
    data=loaded;
  }
  let failed=false;
  function save(){
    try{writeFileSync(file+".tmp",JSON.stringify(data),{mode:0o600});renameSync(file+".tmp",file);}
    catch{failed=true;throw new Error("OAuth state write failed");}
  }
  save();
  const pending=new Map<string,Grant>();
  function sweep(){
    const t=now();
    for(const [k,v] of pending)if(v.exp<=t)pending.delete(k);
    for(const [k,v] of Object.entries(data.codes))if(v.exp<=t)delete data.codes[k];
    for(const [k,v] of Object.entries(data.tokens))if(v.exp<=t)delete data.tokens[k];
  }
  function err(res:Response,error:string,status=400){res.status(status).json({error});}
  // Do not log request URLs, headers, tickets, authorization codes or credentials.
  function audit(event:string,reason?:string){console.error(JSON.stringify({event,...(reason?{reason}:{})}));}
  const secure:RequestHandler=(_req,res,next)=>{
    res.set({"Cache-Control":"no-store",Pragma:"no-cache","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});
    if(failed){err(res,"temporarily_unavailable",503);return;}next();
  };
  const clientFor=(id:string)=>Object.prototype.hasOwnProperty.call(data.clients,id)?data.clients[id]:undefined;
  function pair(client:string,family:string){
    const access=random(),refresh=random();
    data.tokens[hash(access)]={client,family,kind:"access",exp:now()+ACCESS};
    data.tokens[hash(refresh)]={client,family,kind:"refresh",exp:now()+REFRESH};
    save();
    return {access_token:access,refresh_token:refresh,token_type:"Bearer",expires_in:ACCESS,scope:SCOPE};
  }
  const metadata={resource,authorization_servers:[resource],scopes_supported:[SCOPE],bearer_methods_supported:["header"]};
  const serverMetadata={issuer:resource,authorization_endpoint:base+root+"/authorize",token_endpoint:base+root+"/token",
    registration_endpoint:base+root+"/register",revocation_endpoint:base+root+"/revoke",
    response_types_supported:["code"],grant_types_supported:["authorization_code","refresh_token"],
    token_endpoint_auth_methods_supported:["none"],revocation_endpoint_auth_methods_supported:["none"],
    code_challenge_methods_supported:["S256"],scopes_supported:[SCOPE],authorization_response_iss_parameter_supported:true};
  app.get([pr+"/mcp",pr],limit,secure,(_req,res)=>{res.json(metadata);});
  app.get([as+"/mcp",as],limit,secure,(_req,res)=>{res.json(serverMetadata);});
  app.use(root,limit,secure,express.urlencoded({extended:false,limit:"8kb",parameterLimit:20}));
  app.post(root+"/register",(req,res)=>{
    const b=req.body??{};
    if(!Array.isArray(b.redirect_uris)||!b.redirect_uris.length||b.redirect_uris.length>4||
       !b.redirect_uris.every((v:unknown)=>typeof v==="string"&&v.length<=2048&&validRedirect(v))||
       (b.token_endpoint_auth_method!==undefined&&b.token_endpoint_auth_method!=="none"))
      return err(res,"invalid_client_metadata");
    if(Object.keys(data.clients).length>=500)return err(res,"temporarily_unavailable",503);
    const client="gd_"+random();
    data.clients[client]={redirects:[...new Set<string>(b.redirect_uris)]};save();
    res.status(201).json({client_id:client,client_id_issued_at:now(),redirect_uris:data.clients[client].redirects,
      token_endpoint_auth_method:"none",response_types:["code"],grant_types:["authorization_code","refresh_token"],scope:SCOPE});
  });
  app.get(root+"/authorize",(req,res)=>{
    sweep();
    const q=req.query,client=str(q.client_id),redirect=str(q.redirect_uri),ch=str(q.code_challenge);
    if(!clientFor(client)?.redirects.includes(redirect)||q.response_type!=="code"||q.code_challenge_method!=="S256"||
       !/^[A-Za-z0-9_-]{43}$/.test(ch)||q.resource!==resource||
       (q.scope!==undefined&&q.scope!==SCOPE)||(q.state!==undefined&&!str(q.state)))return err(res,"invalid_request");
    if(pending.size>=300)return err(res,"temporarily_unavailable",503);
    const ticket=random();pending.set(hash(ticket),{client,redirect,challenge:ch,state:str(q.state),exp:now()+CODE});
    // HTML form POSTs send Origin: null under no-referrer; preserve the origin
    // without leaking the authorization query or accepting cross-origin submissions.
    res.setHeader("Referrer-Policy","strict-origin");
    // Chrome applies form-action to redirects too. The callback was already
    // validated against the exact ChatGPT HTTPS redirect allowlist above.
    res.setHeader("Content-Security-Policy","default-src 'none'; form-action 'self' "+redirect+"; frame-ancestors 'none'; base-uri 'none'");
    res.type("html").send('<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>GarroWare Dolibarr</title><h1>Autorizza ChatGPT</h1><p>Consenti accesso agli strumenti Dolibarr MCP configurati, inclusa la scrittura se abilitata. Inserisci il token di approvazione OAuth del tuo server.</p><form method="post" action="/mcp/oauth/authorize"><input type="hidden" name="ticket" value="'+ticket+'"><label>Token di approvazione <input type="password" name="approval" required autocomplete="off"></label> <button type="submit">Autorizza</button></form></html>');
  });
  app.post(root+"/authorize",(req,res)=>{
    if(req.headers.origin&&req.headers.origin!==base){audit("oauth_approval_denied","origin");return err(res,"access_denied",403);}
    const b=req.body??{},key=hash(str(b.ticket)),g=pending.get(key);pending.delete(key);
    if(!g||g.exp<=now()){audit("oauth_approval_denied","ticket_missing_or_expired");return err(res,"access_denied",403);}
    if(!equal(str(b.approval),config.approvalToken)){audit("oauth_approval_denied","approval_mismatch");return err(res,"access_denied",403);}
    sweep();if(Object.keys(data.codes).length>=500)return err(res,"temporarily_unavailable",503);
    const code=random();data.codes[hash(code)]={...g,exp:now()+CODE};save();
    const redirect=new URL(g.redirect);redirect.searchParams.set("code",code);redirect.searchParams.set("iss",resource);
    if(g.state)redirect.searchParams.set("state",g.state);audit("oauth_approval_granted");res.redirect(303,redirect.href);
  });
  app.post(root+"/token",(req,res)=>{
    sweep();const b=req.body??{},client=str(b.client_id);
    if(!clientFor(client))return err(res,"invalid_client",401);
    if(b.scope!==undefined&&b.scope!==SCOPE)return err(res,"invalid_scope");
    if(b.resource!==resource&&!(b.grant_type==="refresh_token"&&b.resource===undefined))return err(res,"invalid_target");
    if(b.grant_type==="authorization_code"){
      const key=hash(str(b.code)),g=data.codes[key],v=str(b.code_verifier);
      if(!g||g.exp<=now()||g.client!==client||g.redirect!==b.redirect_uri||!/^[A-Za-z0-9._~-]{43,128}$/.test(v)||!equal(pkce(v),g.challenge))
        return err(res,"invalid_grant");
      if(Object.keys(data.tokens).length>=2000)return err(res,"temporarily_unavailable",503);
      delete data.codes[key];const tokens=pair(client,random());audit("oauth_code_exchanged");res.json(tokens);return;
    }
    if(b.grant_type==="refresh_token"){
      const t=data.tokens[hash(str(b.refresh_token))];
      if(!t||t.kind!=="refresh"||t.client!==client||t.exp<=now())return err(res,"invalid_grant");
      for(const [k,v] of Object.entries(data.tokens))if(v.family===t.family)delete data.tokens[k];
      res.json(pair(client,t.family));return;
    }
    return err(res,"unsupported_grant_type");
  });
  app.post(root+"/revoke",(req,res)=>{
    const b=req.body??{},t=data.tokens[hash(str(b.token))];
    if(t&&t.client===str(b.client_id)){
      for(const [k,v] of Object.entries(data.tokens))if(v.family===t.family)delete data.tokens[k];save();
    }
    res.status(200).end();
  });
  return {challenge:'Bearer resource_metadata="'+base+pr+'/mcp", scope="'+SCOPE+'"',
    authenticate(token:string):string|undefined{
      if(failed||!token||token.length>2048)return undefined;
      const t=data.tokens[hash(token)];
      return t&&t.kind==="access"&&t.exp>now()?"oauth:"+t.family:undefined;
    }};
}
