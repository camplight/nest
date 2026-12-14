// Browser harness for the chat-next suites: a real engine, product API and WebSocket gateway
// (the codex-progress.mjs topology) behind a fresh Vite dev server, one set per runChatTest call.
import {mkdirSync,mkdtempSync,realpathSync,rmSync} from 'node:fs';
import type {IncomingMessage,Server} from 'node:http';
import {createRequire} from 'node:module';
import type {Duplex} from 'node:stream';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {once} from 'node:events';
import {serve} from '@hono/node-server';
import {chromium,type Browser,type BrowserContext,type Page} from 'playwright';
import type {Database} from 'better-sqlite3';
import {createEngine} from '../engine';
import {createOrgOpsClient} from '../../../packages/orgops-client/src/index';
import {createApp} from '../../../apps/api/src/app';
import {attachEngineWebSocket} from '../../../apps/api/src/websocket';
import type {ConnectionProvider} from '../../../apps/api/src/integrations/provider';

export type ChatHarness={
  page:Page;context:BrowserContext;base:string;apiUrl:string;cookie:string;
  engineDb:Database; // the engine database, for fixtures only
  productDb:Database; // the Nest product database, for fixtures only
  project:{id:string;channelId:string};
  post(path:string,body:unknown,headers?:Record<string,string>):Promise<Response>;
  emit(type:string,payload:unknown,opts?:{source?:string;channelId?:string;parentEventId?:string}):Promise<{id:string}>;
  upload(name:string,bytes:Uint8Array,mime:string):Promise<{fileId:string}>;
  loginAs(username:string):Promise<{page:Page}>;
  holdNext(path:string,options?:{query?:Record<string,string>}):{started:Promise<void>;release():void};
  closeWebSocket():Promise<void>;reopenWebSocket():Promise<void>;
  screenshot(name:string):Promise<string>;
  /** With `flows`: runs one hand-off worker tick now (one already running is joined). */
  flowsTick():Promise<void>;
  /** With `flows`: the clock the hand-off worker reads; null is the real clock. */
  setFlowsNow(ms:number|null):void;
  /** One tick of the engine's recurring scheduler now (it also ticks every second); it fires what is due by real time. */
  scheduleTick():Promise<void>;
};
export type ChatTestOptions={
  viewport?:{width:number;height:number};
  chatUi?:'next'|'classic'|'unset';
  colorScheme?:'light'|'dark';
  reducedMotion?:'reduce';
  hasTouch?:boolean;
  fakeMedia?:boolean;
  connections?:unknown; // a ConnectionProvider, as projects.ts builds it
  canvas?:boolean; // NEST_ENABLE_CANVAS for this product API; off unless set
  flows?:boolean; // hand-offs: the runner token is the service token, and the worker ticks every 200 ms
};

const root=join(import.meta.dirname,'../../..');
const owner={username:'demo-owner',password:'password'},runnerToken='fixture-runner',systemAgent='NestSystem';
export const agentName='Pip';
let exitTimer:NodeJS.Timeout|undefined;

const isAssertion=(error:unknown)=>error instanceof Error&&(error.name==='TimeoutError'||error.name==='AssertionError'||(error as {code?:string}).code==='ERR_ASSERTION');
const closeServer=(server:Server,sockets:Set<Duplex>)=>new Promise<void>(resolve=>{for(const socket of sockets)socket.destroy();server.close(()=>resolve());});
const track=(server:Server)=>{const sockets=new Set<Duplex>();server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});return sockets;};

/**
 * The element's box once it exists and passes `ok`. After a reload, a restored element can be laid out again and be
 * hidden for a frame, so a single boundingBox() read right after waitFor() can return null or an older size.
 */
export async function settledBox(locator:import('playwright').Locator,ok:(box:{x:number;y:number;width:number;height:number})=>boolean,what:string,timeout=4000){
  const end=Date.now()+timeout;let last:Awaited<ReturnType<typeof locator.boundingBox>>=null;
  while(Date.now()<end){last=await locator.boundingBox();if(last&&ok(last))return last;await new Promise(resolve=>setTimeout(resolve,50));}
  const error=new Error(`timed out waiting for ${what}: last box ${JSON.stringify(last)}`);error.name='AssertionError';throw error;
}

/**
 * Runs one browser test against fresh servers. A Playwright TimeoutError or an AssertionError prints
 * `RELAY-ASSERT <message>`; any other error prints its stack. Either sets process.exitCode = 1 and
 * returns, so later calls in the same file still run; nothing outlives the call.
 */
export async function runChatTest(name:string,fn:(h:ChatHarness)=>Promise<void>,options:ChatTestOptions={}):Promise<void>{
  clearTimeout(exitTimer);
  console.log(`RUN ${name}`);
  const cleanup:(()=>Promise<void>|void)[]=[];
  let harness:ChatHarness|undefined;
  try{
    harness=await setup(options,cleanup);
    await fn(harness);
    console.log(`PASS ${name}`);
  }catch(error){
    process.exitCode=1;
    if(isAssertion(error))console.log(`RELAY-ASSERT ${String((error as Error).message).replace(/\s+/g,' ').trim()}`);
    else console.error(error instanceof Error?error.stack:error);
    // NEST_FAILURE_SHOTS_DIR (CI debugging): where the failure happened, and the page at that moment.
    const shots=process.env.NEST_FAILURE_SHOTS_DIR;
    if(shots){
      if(isAssertion(error))console.log(`RELAY-STACK ${String((error as Error).stack).split('\n').filter(line=>line.includes('tests/browser/')).slice(0,4).join(' | ')}`);
      const file=name.replace(/[^a-z0-9]+/gi,'-').slice(0,120);
      try{mkdirSync(shots,{recursive:true});await harness?.page.screenshot({path:join(shots,`${file}.png`),fullPage:true});}catch{}
      // The trace (open with `npx playwright show-trace`) has every action, DOM snapshot, console line and request.
      try{await harness?.context.tracing.stop({path:join(shots,`${file}.trace.zip`)});}catch{}
    }
    console.log(`FAIL ${name}`);
  }finally{
    for(const step of cleanup.reverse()){try{await step();}catch(error){console.error('teardown:',error);}}
    // A stray handle must not keep the process alive after the last call.
    exitTimer=setTimeout(()=>process.exit(process.exitCode??0),5000);exitTimer.unref();
  }
}

async function setup(options:ChatTestOptions,cleanup:(()=>Promise<void>|void)[]):Promise<ChatHarness>{
  const dir=mkdtempSync(join(realpathSync(tmpdir()),'nest-chat-harness-'));
  cleanup.push(()=>rmSync(dir,{recursive:true,force:true}));
  const engine=createEngine({dbPath:join(dir,'engine.sqlite'),projectRoot:dir,dataDir:dir,adminUser:owner.username,adminPass:owner.password,runnerToken});
  cleanup.push(()=>engine.db.close());
  const upstream=serve({fetch:engine.app.fetch,hostname:'127.0.0.1',port:0}) as Server;
  const upstreamSockets=track(upstream);engine.injectWebSocket(upstream);await once(upstream,'listening');
  cleanup.push(()=>closeServer(upstream,upstreamSockets));
  const engineUrl=`http://127.0.0.1:${(upstream.address() as {port:number}).port}`;
  let flowsNow:number|null=null;
  const product=createApp({orgops:createOrgOpsClient(engineUrl),dbPath:join(dir,'product.sqlite'),connections:(options.connections as ConnectionProvider|undefined)??null,canvasEnabled:options.canvas===true,
    ...(options.flows?{connectionEngineToken:runnerToken,switchyardCreator:systemAgent,switchyardWorkspaceRoot:join(dir,'managed'),flowsNow:()=>flowsNow??Date.now()}:{})});
  cleanup.push(()=>product.store.db.close());

  // holdNext: the matching request's body is read in full before `started` resolves.
  // A hold matches the pathname (or pathname plus search, exactly) and, with a query filter, every given search param pair.
  const holds:{path:string;query:Record<string,string>;started:()=>void;gate:Promise<void>}[]=[];
  const matches=(hold:typeof holds[number],url:URL)=>(hold.path===url.pathname||hold.path===url.pathname+url.search)
    &&Object.entries(hold.query).every(([key,value])=>url.searchParams.getAll(key).includes(value));
  const fetch=async(request:Request,env?:unknown)=>{
    const url=new URL(request.url),index=holds.findIndex(hold=>matches(hold,url));
    if(index<0)return product.app.fetch(request,env);
    const [hold]=holds.splice(index,1);
    const body=request.method==='GET'||request.method==='HEAD'?undefined:await request.arrayBuffer();
    hold.started();await hold.gate;
    return product.app.fetch(new Request(request.url,{method:request.method,headers:request.headers,body}),env);
  };
  const api=serve({fetch,hostname:'127.0.0.1',port:0}) as Server;
  const apiSockets=track(api);attachEngineWebSocket(api,engineUrl,{canvasPresence:product.canvasPresence});cleanup.push(()=>product.canvasPresence.stop());
  // closeWebSocket: the gateway's upgrade listener only sees upgrades while the socket is open.
  let wsOpen=true;const upgraded=new Set<Duplex>();
  const gateway=api.listeners('upgrade') as ((request:IncomingMessage,socket:Duplex,head:Buffer)=>void)[];
  api.removeAllListeners('upgrade');
  api.on('upgrade',(request:IncomingMessage,socket:Duplex,head:Buffer)=>{
    if(!wsOpen){socket.destroy();return;}
    upgraded.add(socket);socket.once('close',()=>upgraded.delete(socket));
    for(const listener of gateway)listener.call(api,request,socket,head);
  });
  await once(api,'listening');
  cleanup.push(()=>closeServer(api,new Set([...apiSockets,...upgraded])));
  const apiUrl=`http://127.0.0.1:${(api.address() as {port:number}).port}`;

  const uiRequire=createRequire(join(root,'apps/user-ui/package.json'));
  const {createServer}=await import(uiRequire.resolve('vite')) as typeof import('vite');
  // Other browser suites run their own Vite processes. Give each fixture its
  // own optimizer cache so dependency URLs never depend on a previous server.
  const vite=await createServer({root:join(root,'apps/user-ui'),cacheDir:join(dir,'vite-cache'),logLevel:'warn',
    optimizeDeps:{include:['react','react-dom/client','@assistant-ui/react','livekit-client']},
    server:{host:'127.0.0.1',port:0,proxy:{'/api':apiUrl}}});
  cleanup.push(()=>vite.close());
  await vite.listen();
  const base=`http://127.0.0.1:${(vite.httpServer!.address() as {port:number}).port}`;

  const post=(path:string,body:unknown,headers?:Record<string,string>)=>globalThis.fetch(apiUrl+path,{method:'POST',headers:headers??{cookie,'content-type':'application/json'},body:JSON.stringify(body)});
  const must=async(response:Promise<Response>,what:string)=>{const result=await response;if(!result.ok)throw Error(`${what}: ${result.status} ${await result.text()}`);return result;};
  const login=async(username:string,password:string)=>{
    const response=await must(post('/api/auth/login',{username,password},{'content-type':'application/json'}),`login ${username}`);
    return response.headers.getSetCookie()[0].split(';')[0];
  };
  const cookie=await login(owner.username,owner.password);
  await must(post('/api/agents',{name:agentName,icon:'pip',visibility:'PUBLIC',modelId:'wrapped:none',workspacePath:join(dir,'workspace')}),'create agent');
  // The engine takes the service agent's owner and visibility only from a SYSTEM-role agent, which Nest creates it as.
  if(options.flows)await must(post('/api/agents',{name:systemAgent,agentRole:'SYSTEM',modelId:'wrapped:none',workspacePath:join(dir,systemAgent),desiredState:'STOPPED'}),'create system agent');
  if(options.flows){
    // Once the creator exists, so Switchyard's first check never meets a missing one.
    const timer=setInterval(()=>{void product.flows.tick();},200);
    // Teardown runs in reverse: the worker stops before the product DB closes.
    cleanup.push(()=>clearInterval(timer));
  }
  const project=await(await must(post('/api/projects',{id:crypto.randomUUID(),name:'Synthetic chat project',description:'Synthetic test project',members:[{subscriberType:'AGENT',subscriberId:agentName}]}),'create project')).json() as {id:string;channelId:string};

  const browser:Browser=await chromium.launch(options.fakeMedia?{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']}:{});cleanup.push(()=>browser.close());
  const openContext=async(sessionCookie:string)=>{
    const context=await browser.newContext({viewport:options.viewport??{width:1440,height:1000},colorScheme:options.colorScheme,reducedMotion:options.reducedMotion,hasTouch:options.hasTouch});
    await context.addCookies([{name:'nest_session',value:sessionCookie.slice('nest_session='.length),url:base,httpOnly:true}]);
    await context.addInitScript(ws=>{(globalThis as {__NEST_USER_UI_CONFIG__?:unknown}).__NEST_USER_UI_CONFIG__={wsBaseUrl:ws};},apiUrl.replace('http:','ws:')+'/ws');
    if(options.chatUi!=='unset')await context.addInitScript(value=>{try{localStorage.setItem('nest:chat-ui',value);}catch{}},options.chatUi??'next');
    const page=await context.newPage();page.setDefaultTimeout(15000);
    page.on('pageerror',error=>console.error('pageerror:',error.message));
    return {context,page};
  };
  const {context,page}=await openContext(cookie);
  // With NEST_FAILURE_SHOTS_DIR, record a trace of the signed-in page; runChatTest keeps it only on failure.
  if(process.env.NEST_FAILURE_SHOTS_DIR)await context.tracing.start({screenshots:true,snapshots:true});
  const startupErrors:string[]=[];
  page.on('requestfailed',request=>{if(startupErrors.length<8)startupErrors.push(new URL(request.url()).pathname+': '+request.failure()?.errorText);});
  page.on('console',message=>{if(message.type()==='error'&&startupErrors.length<8)startupErrors.push(message.text().slice(0,300));});
  await page.goto(`${base}/?view=projects&project=${project.id}`);
  // The first cold Vite load also optimizes the lazy voice SDK on Linux CI.
  // Give startup its own budget; interactive assertions still use 15 seconds.
  try {await page.getByRole('textbox',{name:'Message',exact:true}).waitFor({timeout:45000});}
  catch(error){
    console.error('Synthetic chat startup:',page.url(),JSON.stringify(startupErrors),(await page.locator('body').innerText()).slice(0,1400));
    // Chromium can invalidate in-flight module requests as the disposable SFU
    // starts its network interfaces. Retry only that transport failure, once;
    // application errors and failures after the reload still fail the suite.
    if(!startupErrors.some(message=>message.includes('net::ERR_NETWORK_CHANGED')))throw error;
    console.log('Retrying synthetic chat startup after Chromium network change');
    await page.reload();
    await page.getByRole('textbox',{name:'Message',exact:true}).waitFor({timeout:45000});
  }

  return {
    page,context,base,apiUrl,cookie,engineDb:engine.db as unknown as Database,productDb:product.store.db as unknown as Database,project,post,
    async emit(type,payload,opts={}){
      const response=await must(post('/api/events',{type,source:opts.source??`agent:${agentName}`,channelId:opts.channelId??project.channelId,payload,...(opts.parentEventId?{parentEventId:opts.parentEventId}:{})},{'content-type':'application/json','x-nest-runner-token':runnerToken}),`emit ${type}`);
      return {id:((await response.json()) as {id:string}).id};
    },
    async upload(name,bytes,mime){
      const form=new FormData();form.append('file',new Blob([bytes],{type:mime}),name);
      const response=await must(globalThis.fetch(apiUrl+'/api/files',{method:'POST',headers:{cookie},body:form}),`upload ${name}`);
      return {fileId:((await response.json()) as {id:string}).id};
    },
    async loginAs(username){
      if(username!==owner.username){
        const invite=await post('/api/humans/invite',{username,tempPassword:owner.password});
        if(!invite.ok&&invite.status!==409)throw Error(`invite ${username}: ${invite.status} ${await invite.text()}`);
        engine.db.prepare('UPDATE humans SET must_change_password=0 WHERE username=?').run(username);
        const member=await post(`/api/projects/${project.id}/members`,{subscriberType:'HUMAN',subscriberId:username});
        if(!member.ok&&member.status!==409)throw Error(`add ${username} to the project: ${member.status} ${await member.text()}`);
      }
      // The human joins the harness project's channel and opens it (a member who does not own the project gets no project page).
      const second=await openContext(await login(username,owner.password));
      await second.page.goto(username===owner.username?`${base}/?view=projects&project=${project.id}`:`${base}/?channel=${project.channelId}`);
      await second.page.getByRole('textbox',{name:'Message',exact:true}).waitFor();
      return {page:second.page};
    },
    holdNext(path,options={}){
      let started!:()=>void,release!:()=>void;
      const startedPromise=new Promise<void>(resolve=>{started=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
      holds.push({path,query:options.query??{},started,gate});cleanup.push(()=>release()); // teardown runs in reverse, so a held request is released before the servers close
      return {started:startedPromise,release};
    },
    async closeWebSocket(){wsOpen=false;for(const socket of upgraded)socket.destroy();},
    async reopenWebSocket(){wsOpen=true;},
    async flowsTick(){await product.flows.tick();},
    setFlowsNow(ms){flowsNow=ms;},
    async scheduleTick(){await engine.recurringScheduler.tick();},
    async screenshot(name){
      const dir=process.env.NEST_CHAT_SHOTS_DIR||join(tmpdir(),'nest-chat-ui-shots',basename(process.cwd()));
      mkdirSync(dir,{recursive:true});const path=join(dir,`${name}.png`);
      await page.screenshot({path,fullPage:true});return path;
    },
  };
}
