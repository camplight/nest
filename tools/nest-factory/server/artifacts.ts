import {invalid} from './protocol';

export const demoPath = '/demo/software-factory';
export function allowedArtifact(path: string) {
  return (
    path === demoPath ||
    path === demoPath + '/' ||
    path === '/api/artifacts' ||
    /^\/demo\/software-factory\/assets\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(path)
  );
}

// One local owner session for the workspace and artifact APIs. Never forward a
// browser's credentials or let a URL resolve beyond the private product API.
export function localSession(origin: string, password: string) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('Local Nest origin required');
  let session: Promise<string> | undefined;
  const call = (path: string, init: RequestInit) =>
    fetch(new URL(path, origin), {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
  async function login() {
    const response = await call('/api/auth/login', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({username: 'local', password}),
    });
    const cookie = response.headers
      .getSetCookie()
      .find(s => s.startsWith('nest_session='))
      ?.split(';')[0];
    await response.body?.cancel();
    if (!response.ok || !cookie) throw invalid('Local Nest sign-in failed', 503);
    return cookie;
  }
  function cookie() {
    return (session ??= login().catch(error => {
      session = undefined;
      throw error;
    }));
  }
  async function read(path: string, init: RequestInit) {
    const current = cookie();
    const headers = new Headers(init.headers);
    headers.set('cookie', await current);
    const response = await call(path, {...init, headers});
    if (response.status === 401 && session === current) session = undefined;
    return response;
  }
  async function request(path: string, init: RequestInit = {}) {
    if (new URL(path, origin).origin !== origin || !/^\/(?:api|demo)\//.test(path))
      throw Error('A local Nest path is required.');
    let response = await read(path, init);
    if (response.status === 401) {
      await response.body?.cancel();
      response = await read(path, init);
    }
    return response;
  }
  return {request, cookie, origin};
}

export function artifactReader(session: ReturnType<typeof localSession>) {
  return async (path: string) => {
    if (!allowedArtifact(path)) return new Response(null, {status: 404});
    const response = await session.request(path);
    if (!response.ok) {
      await response.body?.cancel();
      return new Response(null, {status: response.status === 404 ? 404 : 503});
    }
    if (path === '/api/artifacts') {
      const body = (await response.json()) as {items: {url: string}[]};
      return Response.json({items: body.items.filter(item => item.url === demoPath)});
    }
    return new Response(response.body, {
      headers: {'content-type': response.headers.get('content-type') ?? 'application/octet-stream'},
    });
  };
}
