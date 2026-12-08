import { randomBytes, createHash } from 'node:crypto';
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { OrgOpsClient } from '@nest/orgops-client';

export const X_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'offline.access', 'media.write'];
export const X_CALLBACK = '/api/publisher/x/callback';
const AGENT = 'Publisher';
const BUNDLE = 'X_OAUTH_BUNDLE';
const COOKIE = '__Host-nest_x_oauth';
type Bundle = { status: 'ready' | 'refreshing'; access: string; refresh: string; expiresAt: number; userId: string; username: string; scopes: string[]; ownerId: string; agentId: string };
type Pending = { owner: string; agentId: string; verifier: string; browser: string; expires: number };
export type PublisherXConfig = { origin: string; username: string; engineToken: string; fetch?: typeof fetch; now?: () => number };

/** No provider tokens are stored in the product DB or returned to the browser. */
export function registerPublisherX(app: Hono, orgops: OrgOpsClient, config?: PublisherXConfig) {
  const routes = new Hono();
  const pending = new Map<string, Pending>();
  let busy = false; // One API process; serialize callback and refresh writes to the bundle.
  const now = config?.now ?? Date.now;
  const transport = config?.fetch ?? fetch;
  let origin = '';
  if (config) {
    const u = new URL(config.origin);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || u.pathname !== '/') throw Error('Publisher OAuth requires an HTTPS origin');
    origin = u.origin;
  }
  const ACCOUNT = config?.username.toLowerCase() ?? '';
  if (config && !/^[a-z0-9_]{1,15}$/.test(ACCOUNT)) throw Error('Invalid configured X username');
  const callback = origin + X_CALLBACK;
  const digest = (s: string) => createHash('sha256').update(s).digest('hex');
  routes.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Content-Security-Policy', "default-src 'none'; form-action 'self'; frame-ancestors 'none'");
    if (!config?.engineToken) return c.json({error: 'Publisher X OAuth is not configured'}, 503);
    await next();
  });
  routes.onError((_error, c) => c.json({error: 'X authorization unavailable. Reconnect if a token exchange or refresh was interrupted.'}, 502));
  const serviceHeaders = () => ({'x-orgops-runner-token': config!.engineToken, 'x-orgops-agent-name': AGENT});
  async function agent(headers: HeadersInit) {
    const r = await orgops.request('/api/agents/Publisher', {headers});
    if (!r.ok) throw Error('Agent unavailable');
    return await r.json() as {id: string; ownerHumanId: string};
  }
  async function owner(headers: HeadersInit) {
    const human = await orgops.currentHuman(headers);
    if (!human || human.mustChangePassword) return null;
    const a = await agent(headers);
    return a.ownerHumanId === human.id ? {human, agent: a} : null;
  }
  async function credentials(headers: HeadersInit) {
    const r = await orgops.request('/api/secrets/env', {headers});
    if (!r.ok) throw Error('Secrets unavailable');
    const env = await r.json() as Record<string, string>;
    if (!env.X_CLIENT_ID || !env.X_CLIENT_SECRET) throw Error('Client credentials missing');
    return {id: env.X_CLIENT_ID, secret: env.X_CLIENT_SECRET, bundle: env[BUNDLE]};
  }
  async function save(bundle: Bundle, headers: HeadersInit) {
    const h = new Headers(headers); h.set('content-type', 'application/json');
    const r = await orgops.request('/api/secrets', {method:'POST', headers:h,
      body: JSON.stringify({scopeType:'private', scopeId:AGENT, key:BUNDLE, value:JSON.stringify(bundle)})});
    if (!r.ok) throw Error('Token storage failed');
  }
  async function exchange(id: string, secret: string, body: Record<string,string>) {
    const r = await transport('https://api.x.com/2/oauth2/token', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{'content-type':'application/x-www-form-urlencoded', authorization:'Basic '+Buffer.from(encodeURIComponent(id)+':'+encodeURIComponent(secret)).toString('base64')},
      body:new URLSearchParams(body),
    });
    if (!r.ok) throw Error('X token exchange failed');
    const token = await r.json() as Record<string, unknown>;
    if (typeof token.access_token !== 'string' || !token.access_token || typeof token.expires_in !== 'number' || token.expires_in <= 0 || !Number.isFinite(token.expires_in) || String(token.token_type).toLowerCase() !== 'bearer') throw Error('Invalid token response');
    return {access:token.access_token, refresh:typeof token.refresh_token === 'string' ? token.refresh_token : undefined,
      expiresAt:now()+token.expires_in*1000, scopes:typeof token.scope === 'string' ? token.scope.split(' ') : undefined};
  }
  const fullScopes = (scopes?: string[]) => !!scopes && X_SCOPES.every(s => scopes.includes(s));
  routes.get('/connect', async c => {
    if (!await owner(c.req.raw.headers)) return c.text('Sign in to Nest as the owner of Publisher first.', 403);
    return c.html(`<!doctype html><meta charset="utf-8"><title>Connect Publisher to X</title><h1>Connect Publisher to X</h1><p>Authorize as @${ACCOUNT}. Publishing remains disabled.</p><form method="post" action="/api/publisher/x/start"><button>Continue to X</button></form>`);
  });
  routes.post('/start', async c => {
    if (c.req.header('origin') !== origin) return c.text('Invalid origin', 403);
    const who = await owner(c.req.raw.headers);
    if (!who) return c.text('Only Publisher’s owner can connect X.', 403);
    const creds = await credentials(serviceHeaders());
    for (const [k,v] of pending) if (v.expires < now() || v.owner === who.human.id) pending.delete(k);
    if (pending.size >= 100) return c.text('Too many pending authorizations', 429);
    const state = randomBytes(32).toString('base64url');
    const browser = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    pending.set(digest(state), {owner:who.human.id, agentId:who.agent.id, verifier, browser:digest(browser), expires:now()+300000});
    setCookie(c, COOKIE, browser, {secure:true, httpOnly:true, sameSite:'Lax', path:'/', maxAge:300});
    const url = new URL('https://x.com/i/oauth2/authorize');
    url.search = new URLSearchParams({response_type:'code', client_id:creds.id, redirect_uri:callback,
      scope:X_SCOPES.join(' '), state, code_challenge:createHash('sha256').update(verifier).digest('base64url'), code_challenge_method:'S256'}).toString();
    return c.redirect(url.toString(), 303);
  });
  routes.get('/callback', async c => {
    const states = c.req.queries('state'); const codes = c.req.queries('code');
    if (!states || states.length !== 1 || states[0].length > 128) return c.text('Invalid authorization state', 400);
    const key = digest(states[0]); const p = pending.get(key);
    if (!p || p.expires < now() || digest(getCookie(c, COOKIE) ?? '') !== p.browser) return c.text('Authorization expired or browser mismatch. Start again.', 400);
    const who = await owner(c.req.raw.headers);
    if (!who || who.human.id !== p.owner || who.agent.id !== p.agentId) return c.text('Authorization owner mismatch', 403);
    if (busy) return c.text('An X credential operation is in progress. Start again.', 409);
    pending.delete(key); deleteCookie(c, COOKIE, {secure:true, path:'/'});
    if (c.req.query('error') || !codes || codes.length !== 1 || !codes[0] || codes[0].length > 4096) return c.text('X authorization was declined or invalid. Start again.', 400);
    busy = true;
    try {
      const creds = await credentials(serviceHeaders());
      const t = await exchange(creds.id, creds.secret, {grant_type:'authorization_code',code:codes[0],redirect_uri:callback,code_verifier:p.verifier});
      if (!t.refresh || !fullScopes(t.scopes)) throw Error('Missing requested scopes or refresh token');
      const r = await transport('https://api.x.com/2/users/me', {headers:{authorization:'Bearer '+t.access},redirect:'error',signal:AbortSignal.timeout(10000)});
      if (!r.ok) throw Error('Identity check failed');
      const {data} = await r.json() as {data?:{id?:string;username?:string}};
      if (!data?.id || data.username?.toLowerCase() !== ACCOUNT) return c.text(`Wrong X account. Authorize as @${ACCOUNT}.`, 403);
      await save({status:'ready',access:t.access,refresh:t.refresh,expiresAt:t.expiresAt,userId:data.id,username:ACCOUNT,scopes:t.scopes!,ownerId:who.human.id,agentId:who.agent.id}, serviceHeaders());
      return c.redirect('/api/publisher/x/connected',303);
    } finally {busy=false;}
  });
  routes.get('/connected', async c => {
    if (!await owner(c.req.raw.headers)) return c.text('Sign in as Publisher’s owner.',403);
    const creds=await credentials(serviceHeaders());
    const b=creds.bundle ? JSON.parse(creds.bundle) as Bundle : null;
    return c.text(b?.status==='ready' ? `X connected as @${ACCOUNT}. Publishing remains disabled.` : 'X is not connected. Start authorization again.');
  });
  // Fixed Publisher scripts call this with their own scoped engine credential.
  // No human/browser credential can obtain the access token from this route.
  routes.post('/access-token', async c => {
    if (c.req.header('cookie') || c.req.header('origin')) return c.text('Runner only',403);
    const headers = new Headers(c.req.raw.headers);
    if (!(headers.get('x-orgops-runner-token') || headers.get('x-nest-runner-token'))) return c.text('Runner required',401);
    headers.delete('authorization'); headers.delete('x-nest-agent-name');
    headers.set('x-orgops-agent-name',AGENT);
    const identity = await orgops.request('/api/auth/me',{headers});
    if (!identity.ok || (await identity.json() as {username?:string}).username !== 'runner') return c.text('Runner required',403);
    // Engine enforces the runner token's agent scope on /secrets/env and writes.
    if (busy) return c.text('Credential operation in progress',409);
    busy=true;
    try {
      const a=await agent(headers);
      const creds=await credentials(headers);
      const b=JSON.parse(creds.bundle ?? 'null') as Bundle | null;
      if (!b || b.ownerId !== a.ownerHumanId || b.agentId !== a.id || b.status !== 'ready' || b.username.toLowerCase() !== ACCOUNT || !b.refresh || !b.access || !fullScopes(b.scopes)) return c.text('Reconnect X',409);
      if (b.expiresAt > now()+120000) return c.json({accessToken:b.access,expiresAt:b.expiresAt});
      // Persist an intent BEFORE consuming a potentially single-use refresh token.
      // Crash/network uncertainty/storage failure requires reauthorization, never a blind retry.
      await save({...b,status:'refreshing'},headers);
      const t=await exchange(creds.id,creds.secret,{grant_type:'refresh_token',refresh_token:b.refresh});
      const scopes=t.scopes ?? b.scopes;
      if (!fullScopes(scopes)) throw Error('Refresh lost required scopes');
      const next:Bundle={...b,status:'ready',access:t.access,refresh:t.refresh || b.refresh,expiresAt:t.expiresAt,scopes};
      await save(next,headers);
      return c.json({accessToken:next.access,expiresAt:next.expiresAt});
    } finally {busy=false;}
  });
  routes.all('*',c=>c.text('Not found',404));
  app.route('/api/publisher/x',routes);
}
