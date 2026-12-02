/** Return a refreshed X token to fixed scripts only; never log this value. */
export async function accessToken({env=process.env,fetchImpl=fetch}={}) {
  const base=new URL(env.NEST_API_URL ?? 'http://127.0.0.1:8787');
  if(base.username || base.password || base.search || base.hash || base.pathname!=='/' || !(base.protocol==='https:' || base.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname))) throw Error('Invalid Nest origin');
  if(!env.ORGOPS_RUNNER_TOKEN)throw Error('Publisher runner credential unavailable');
  const r=await fetchImpl(new URL('/api/publisher/x/access-token',base),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{'x-orgops-runner-token':env.ORGOPS_RUNNER_TOKEN,'x-orgops-agent-name':'Publisher'},
  });
  if(!r.ok)throw Error(`X authorization unavailable (${r.status}); do not retry an uncertain refresh. Reconnect if required.`);
  const b=await r.json();
  if(typeof b.accessToken!=='string' || !b.accessToken || !Number.isFinite(b.expiresAt) || b.expiresAt <= Date.now())throw Error('X authorization response invalid');
  return b.accessToken;
}
