// Canvas new chat: a placeholder holds the landing spot and New chat shows it is busy from the click until the card is
// placed; a failed create clears both. Real engine and API; the create request is held or failed in the browser. Synthetic data.
import assert from 'node:assert/strict';
import type {Page} from 'playwright';
import {runChatTest,type ChatHarness} from '../support/chat-harness';

async function call<T>(h:ChatHarness,method:string,path:string,body?:unknown):Promise<T>{
  const response=await fetch(h.apiUrl+path,{method,headers:{cookie:h.cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response.ok)throw Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.status===204?undefined as T:await response.json() as T;
}
async function openCanvas(page:Page,base:string,id:string){
  await page.goto(`${base}/?view=canvas&canvas=${id}`);
  await page.locator('.canvas-surface .canvas-world').waitFor({state:'attached'});
  await page.getByLabel('Zoom level',{exact:true}).waitFor();
}

await runChatTest('canvas new chat: a placeholder holds the spot and New chat is busy until the chat opens, and a failure clears both',async h=>{
  const {page,base}=h;
  const canvas=await call<{id:string}>(h,'POST','/api/canvases',{id:crypto.randomUUID(),name:'Synthetic new chat canvas'});
  await openCanvas(page,base,canvas.id);
  const newChat=page.getByRole('toolbar',{name:'Canvas tools',exact:true}).getByRole('button',{name:'New chat',exact:true});
  const ghost=page.getByRole('status',{name:'Starting a new chat',exact:true});
  let rosterReads=0,creates=0;
  page.on('request',request=>{
    if(new URL(request.url()).pathname==='/api/projects/members')rosterReads+=1;
    if(request.method()==='POST'&&new URL(request.url()).pathname==='/api/projects')creates+=1;
  });

  // Held on its way to the server: the placeholder and the busy button show at once.
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/projects',async route=>{
    if(route.request().method()!=='POST')return route.continue();
    await held;await route.continue();
  });
  const created=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/projects');
  await newChat.click();
  await ghost.waitFor();
  assert.equal(await ghost.textContent(),'Starting chat…');
  assert.equal(await newChat.getAttribute('aria-busy'),'true','New chat is busy');
  await newChat.click();
  // World position (the view moves when the chat opens, so screen boxes are not comparable).
  const ghostAt=await ghost.evaluate(el=>({x:parseFloat((el as HTMLElement).style.left),y:parseFloat((el as HTMLElement).style.top)}));
  release();
  const project=await(await created).json() as {channelId:string};
  await ghost.waitFor({state:'detached'});
  const card=page.locator(`.canvas-card[data-channel-id="${project.channelId}"]`);
  await card.waitFor();
  const placed=(await call<{cards:{channelId:string;x:number;y:number}[]}>(h,'GET',`/api/canvases/${canvas.id}/board`)).cards.find(c=>c.channelId===project.channelId);
  assert.deepEqual(placed&&{x:placed.x,y:placed.y},ghostAt,'the card lands where the placeholder was');
  assert.equal(await newChat.getAttribute('aria-busy'),null,'New chat is no longer busy');
  await page.locator('.canvas-chat:not(.is-passive)').waitFor();
  assert.equal(creates,1,'a second click while starting does not start another chat');
  assert.equal(rosterReads,0,'the canvas does not read the roster before creating');
  await page.unroute('**/api/projects');

  // A failed create: the placeholder goes, New chat is free again and the toast says so.
  await page.route('**/api/projects',route=>route.request().method()==='POST'?route.fulfill({status:500,contentType:'application/json',body:'{"error":"Synthetic failure"}'}):route.continue());
  await page.keyboard.press('Escape');
  await newChat.click();
  await page.locator('.canvas-notice').filter({hasText:'Could not start a new chat. Try again.'}).waitFor();
  await ghost.waitFor({state:'detached'});
  assert.equal(await newChat.getAttribute('aria-busy'),null,'New chat is free again after a failure');
  await page.unroute('**/api/projects');
},{canvas:true,viewport:{width:1440,height:900}});
