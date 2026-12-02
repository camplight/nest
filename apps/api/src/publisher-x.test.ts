import {describe,it,expect} from 'vitest';
import {Hono} from 'hono';
import type {OrgOpsClient} from '@nest/orgops-client';
import {registerPublisherX,X_SCOPES,X_CALLBACK} from './publisher-x';

const origin='https://nest.example';
function fixture() {
  let time=1000000, bundle:string|undefined, failSave=false, failRefresh=false, username='examplebrand', ownerId='owner', omitMedia=false, failReady=false;
  const calls:Array<{url:string;init:RequestInit}>=[];
  const writes:any[]=[];
  const env={X_CLIENT_ID:'client-id',X_CLIENT_SECRET:'client-secret'};
  const engine={
    currentHuman:async(h:HeadersInit)=> new Headers(h).get('cookie')?.includes('nest_session=owner') ? {id:'owner',username:'dany',mustChangePassword:false} : null,
    request:async(path:string,init:RequestInit={})=>{
      const h=new Headers(init.headers);
      if(path==='/api/agents/Publisher')return Response.json({id:'publisher-id',ownerHumanId:ownerId});
      const token=h.get('x-orgops-runner-token');
      if(path==='/api/auth/me')return Response.json({username:token==='publisher-runner' || token==='other-runner'?'runner':'no'}, {status:token?200:401});
      if(token!=='service' && token!=='publisher-runner')return Response.json({error:'forbidden'},{status:403});
      if(path==='/api/secrets/env'){
        expect(h.get('x-orgops-agent-name')).toBe('Publisher');
        return Response.json({...env,X_OAUTH_BUNDLE:bundle});
      }
      if(path==='/api/secrets'){
        const body=JSON.parse(String(init.body));
        expect(body.scopeType).toBe('private');expect(body.scopeId).toBe('Publisher');expect(body.key).toBe('X_OAUTH_BUNDLE');
        if(failSave || failReady && JSON.parse(body.value).status==='ready')return new Response('',{status:500});
        writes.push(body);bundle=body.value;return Response.json({ok:true});
      }
      throw Error('Unexpected engine route');
    },
  } as unknown as OrgOpsClient;
  const transport=async(url:any,init:RequestInit={})=>{
    calls.push({url:String(url),init});
    expect(init.redirect).toBe('error');
    if(String(url).endsWith('/users/me'))return Response.json({data:{id:'x-user',username}});
    expect(String(url)).toBe('https://api.x.com/2/oauth2/token');
    expect(new Headers(init.headers).get('authorization')).toBe('Basic '+Buffer.from('client-id:client-secret').toString('base64'));
    const refresh=new URLSearchParams(String(init.body)).get('grant_type')==='refresh_token';
    if(refresh && failRefresh)throw Error('uncertain');
    return Response.json({access_token:refresh?'access-2':'access-1',refresh_token:refresh?'refresh-2':'refresh-1',token_type:'bearer',expires_in:3600,scope:X_SCOPES.filter(scope=>!omitMedia || scope!=='media.write').join(' ')});
  };
  const app=new Hono();registerPublisherX(app,engine,{origin,username:'examplebrand',engineToken:'service',fetch:transport as typeof fetch,now:()=>time});
  async function begin(){
    const response=await app.request(origin+'/api/publisher/x/start',{method:'POST',headers:{origin,cookie:'nest_session=owner'}});
    expect(response.status).toBe(303);
    const auth=new URL(response.headers.get('location')!);
    const cookie='nest_session=owner; '+response.headers.get('set-cookie')!.split(';')[0];
    return {auth,cookie};
  }
  async function finish(){const {auth,cookie}=await begin();return app.request(origin+X_CALLBACK+'?code=one-code&state='+auth.searchParams.get('state'),{headers:{cookie}});}
  const access=(token='publisher-runner')=>app.request(origin+'/api/publisher/x/access-token',{method:'POST',headers:{'x-orgops-runner-token':token}});
  return {app,begin,finish,access,calls,writes,getBundle:()=>JSON.parse(bundle??'null'),advance:()=>{time+=3600000;},failRefresh:()=>{failRefresh=true;},failSave:()=>{failSave=true;},wrongUser:()=>{username='wrong';},changeOwner:()=>{ownerId='new-owner';},omitMedia:()=>{omitMedia=true;},failReady:()=>{failReady=true;}};
}
describe('Publisher-managed X OAuth',()=>{
  it('is disabled without configuration',async()=>{const a=new Hono();registerPublisherX(a,{} as OrgOpsClient);expect((await a.request('/api/publisher/x/connect')).status).toBe(503);});
  it('requires HTTPS fixed origin',()=>{expect(()=>registerPublisherX(new Hono(),{} as OrgOpsClient,{origin:'http://evil.test',username:'examplebrand',engineToken:'test'})).toThrow();});
  it('requires owner and same origin before start',async()=>{const f=fixture();expect((await f.app.request(origin+'/api/publisher/x/start',{method:'POST',headers:{origin}})).status).toBe(403);expect((await f.app.request(origin+'/api/publisher/x/start',{method:'POST',headers:{origin:'https://evil',cookie:'nest_session=owner'}})).status).toBe(403);expect(f.calls).toHaveLength(0);});
  it('generates S256, exact callback, full scopes, no client secret',async()=>{const f=fixture();const {auth}=await f.begin();expect(auth.origin).toBe('https://x.com');expect(auth.searchParams.get('redirect_uri')).toBe(origin+X_CALLBACK);expect(auth.searchParams.get('scope')).toBe(X_SCOPES.join(' '));expect(auth.searchParams.get('code_challenge_method')).toBe('S256');expect(auth.searchParams.get('code_challenge')).toHaveLength(43);expect(auth.toString()).not.toContain('client-secret');});
  it('rejects wrong browser and expired state with no exchange',async()=>{const f=fixture();const {auth,cookie}=await f.begin();const u=origin+X_CALLBACK+'?code=c&state='+auth.searchParams.get('state');expect((await f.app.request(u,{headers:{cookie:'nest_session=owner'}})).status).toBe(400);f.advance();expect((await f.app.request(u,{headers:{cookie}})).status).toBe(400);expect(f.calls).toHaveLength(0);});
  it('stores tokens only privately, consumes state once, hides tokens from browser',async()=>{const f=fixture();const {auth,cookie}=await f.begin();const u=origin+X_CALLBACK+'?code=c&state='+auth.searchParams.get('state');const response=await f.app.request(u,{headers:{cookie}});expect(response.status).toBe(303);expect(await response.text()).not.toContain('access-1');expect(f.getBundle().refresh).toBe('refresh-1');expect((await f.app.request(u,{headers:{cookie}})).status).toBe(400);expect(f.writes).toHaveLength(1);});
  it('does not save tokens for a different account',async()=>{const f=fixture();f.wrongUser();expect((await f.finish()).status).toBe(403);expect(f.writes).toHaveLength(0);});
  it('rejects browser and other agent token reads',async()=>{const f=fixture();await f.finish();expect((await f.access('other-runner')).status).toBe(502);expect((await f.app.request(origin+'/api/publisher/x/access-token',{method:'POST',headers:{cookie:'nest_session=owner','x-orgops-runner-token':'publisher-runner'}})).status).toBe(403);});
  it('reuses fresh access and atomically stores a rotated pair before returning',async()=>{const f=fixture();await f.finish();expect(await (await f.access()).json()).toMatchObject({accessToken:'access-1'});expect(f.calls).toHaveLength(2);f.advance();expect(await (await f.access()).json()).toMatchObject({accessToken:'access-2'});expect(f.writes.map(w=>JSON.parse(w.value).status)).toEqual(['ready','refreshing','ready']);expect(f.getBundle().refresh).toBe('refresh-2');});
  it('never retries an uncertain refresh',async()=>{const f=fixture();await f.finish();f.advance();f.failRefresh();expect((await f.access()).status).toBe(502);const count=f.calls.length;expect((await f.access()).status).toBe(409);expect(f.calls).toHaveLength(count);expect(f.getBundle().status).toBe('refreshing');});
  it('rejects missing media scope before storing tokens',async()=>{const f=fixture();f.omitMedia();expect((await f.finish()).status).toBe(502);expect(f.writes).toHaveLength(0);});
  it('invalidates an authorization after agent ownership changes',async()=>{const f=fixture();await f.finish();f.changeOwner();expect((await f.access()).status).toBe(409);expect(f.calls).toHaveLength(2);});
  it('serializes concurrent refreshes',async()=>{const f=fixture();await f.finish();f.advance();const results=await Promise.all([f.access(),f.access()]);expect(results.map(r=>r.status).sort()).toEqual([200,409]);expect(f.calls).toHaveLength(3);});
  it('does not expose refreshed tokens if replacement storage fails',async()=>{const f=fixture();await f.finish();f.advance();f.failReady();const response=await f.access();expect(response.status).toBe(502);expect(await response.text()).not.toContain('access-2');expect(f.getBundle().status).toBe('refreshing');const count=f.calls.length;expect((await f.access()).status).toBe(409);expect(f.calls).toHaveLength(count);});
  it('does not send refresh if durable intent cannot be stored',async()=>{const f=fixture();await f.finish();f.advance();f.failSave();expect((await f.access()).status).toBe(502);expect(f.calls).toHaveLength(2);});
});
