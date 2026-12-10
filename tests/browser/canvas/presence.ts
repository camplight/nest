// Live presence on a shared canvas: faces, cursors, live moves, one hand per card and instant refresh. Two sessions
// on the real engine, API and presence socket. Synthetic data.
import assert from 'node:assert/strict';
import type {Page} from 'playwright';
import {runChatTest,type ChatHarness} from '../support/chat-harness';

async function call<T>(h:ChatHarness,method:string,path:string,body?:unknown):Promise<T>{
  const response=await fetch(h.apiUrl+path,{method,headers:{cookie:h.cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response.ok)throw Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.status===204?undefined as T:await response.json() as T;
}
const cardAt=(page:Page,channelId:string)=>page.locator(`.canvas-card[data-channel-id="${channelId}"]`);
const transform=(page:Page,channelId:string)=>cardAt(page,channelId).evaluate(el=>(el as HTMLElement).style.transform);

await runChatTest('canvas presence: faces, cursors, live moves, one hand per card and instant refresh',async h=>{
  const {page,base}=h;
  const {id}=await call<{id:string}>(h,'POST','/api/canvases',{id:crypto.randomUUID(),name:'Together'});
  const chat=h.project.channelId;
  await call(h,'POST',`/api/canvases/${id}/cards`,{cards:[{channelId:chat,x:200,y:160}]});
  const mate=await h.loginAs('mate');
  const humans=await call<{id:string;username:string}[]>(h,'GET','/api/humans');
  const version=(await call<{id:string;version:number}[]>(h,'GET','/api/canvases')).find(c=>c.id===id)!.version;
  await call(h,'PUT',`/api/canvases/${id}/members`,{visibility:'shared',members:[{humanId:humans.find(x=>x.username==='mate')!.id,role:'edit'}],version});

  await page.goto(`${base}/?view=canvas&canvas=${id}`);
  await mate.page.goto(`${base}/?view=canvas&canvas=${id}`);
  await cardAt(page,chat).waitFor();
  await cardAt(mate.page,chat).waitFor();

  // Here now: each sees the other's face, never their own.
  const ownerFace=mate.page.getByRole('group',{name:'Here now'}).getByRole('button',{name:'demo-owner is here',exact:true});
  const mateFace=page.getByRole('group',{name:'Here now'}).getByRole('button',{name:'mate is here',exact:true});
  await ownerFace.waitFor({timeout:5000});
  await mateFace.waitFor({timeout:5000});
  assert.equal(await page.getByRole('button',{name:'demo-owner is here',exact:true}).count(),0,'no face of your own');

  // Cursors: the owner points at the canvas and the teammate sees it, named.
  const surface=await page.locator('.canvas-surface').boundingBox();
  assert.ok(surface);
  await page.mouse.move(surface.x+surface.width*0.7,surface.y+surface.height*0.6,{steps:3});
  const cursor=mate.page.locator('.canvas-cursor',{hasText:'demo-owner'});
  await cursor.waitFor({timeout:5000});
  await h.screenshot('presence-cursor');

  // Live move: the teammate sees the card move before the owner lets go, outlined and named.
  const box=await cardAt(page,chat).locator('.canvas-card-title').boundingBox();
  assert.ok(box);
  const theirsBefore=await transform(mate.page,chat);
  const start={x:box.x+box.width/2,y:box.y+box.height/2};
  await page.mouse.move(start.x,start.y);
  await page.mouse.down();
  await page.mouse.move(start.x+120,start.y+40,{steps:6});
  await page.mouse.move(start.x+240,start.y+80,{steps:6});
  await mate.page.waitForFunction(([selector,before])=>(document.querySelector(selector) as HTMLElement|null)?.style.transform!==before,
    [`.canvas-card[data-channel-id="${chat}"]`,theirsBefore] as const,{timeout:4000});
  await mate.page.locator('.canvas-held',{hasText:'demo-owner'}).waitFor({timeout:4000});
  // What the teammate sees, next to the harness's own shots.
  await mate.page.screenshot({path:(await h.screenshot('presence-live-move')).replace(/presence-live-move\.png$/,'presence-live-move-mate.png')});

  // One hand per card: the teammate's drag on it pans instead and saves nothing.
  let mateWrites=0;
  const countWrites=(request:{method():string;url():string})=>{ if(request.method()==='PATCH'&&request.url().includes('/cards/'))mateWrites++; };
  mate.page.on('request',countWrites);
  const held=await cardAt(mate.page,chat).locator('.canvas-card-title').boundingBox();
  assert.ok(held);
  await mate.page.mouse.move(held.x+held.width/2,held.y+held.height/2);
  await mate.page.mouse.down();
  await mate.page.mouse.move(held.x+held.width/2-150,held.y+held.height/2+60,{steps:5});
  await mate.page.mouse.up();

  // The owner lets go: the teammate's card lands where it was saved, well before the 5 s sync.
  const saved=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes(`/cards/${chat}`));
  await page.mouse.up();
  assert.equal((await saved).status(),200);
  const released=Date.now();
  const ours=await transform(page,chat);
  await mate.page.waitForFunction(([selector,want])=>(document.querySelector(selector) as HTMLElement|null)?.style.transform===want,
    [`.canvas-card[data-channel-id="${chat}"]`,ours] as const,{timeout:4000});
  assert.ok(Date.now()-released<3000,`the move arrived in ${Date.now()-released} ms`);
  await mate.page.locator('.canvas-held').waitFor({state:'detached',timeout:4000});
  mate.page.off('request',countWrites);
  assert.equal(mateWrites,0,'the teammate saved no move of a card someone else held');

  // One hand per card from the keyboard too: arrow keys on a card someone else holds move nothing and save nothing.
  const press=await cardAt(page,chat).locator('.canvas-card-title').boundingBox();
  assert.ok(press);
  await page.mouse.move(press.x+press.width/2,press.y+press.height/2);
  await page.mouse.down();
  await page.mouse.move(press.x+press.width/2+60,press.y+press.height/2+30,{steps:4});
  await mate.page.locator('.canvas-held',{hasText:'demo-owner'}).waitFor({timeout:4000});
  mate.page.on('request',countWrites);
  await cardAt(mate.page,chat).focus();
  for(let n=0;n<3;n++)await mate.page.keyboard.press('ArrowRight');
  await mate.page.waitForTimeout(900);
  mate.page.off('request',countWrites);
  assert.equal(mateWrites,0,'the teammate saved no keyboard move of a card someone else held');
  const again=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes(`/cards/${chat}`));
  await page.mouse.up();
  assert.equal((await again).status(),200);
  await mate.page.locator('.canvas-held').waitFor({state:'detached',timeout:4000});

  // A face shows where its person is: the teammate jumps to the owner's cursor.
  await ownerFace.click();

  // The canvas going away mid-drag (the phone List toggle) lets go, so the card is not left locked for the teammate.
  const small=await cardAt(page,chat).locator('.canvas-card-title').boundingBox();
  assert.ok(small);
  await page.mouse.move(small.x+small.width/2,small.y+small.height/2);
  await page.mouse.down();
  await page.mouse.move(small.x+small.width/2+30,small.y+small.height/2+20,{steps:4});
  await page.setViewportSize({width:390,height:844});
  await page.mouse.move(small.x+small.width/2-200,small.y+small.height/2+10,{steps:2});
  await mate.page.locator('.canvas-held',{hasText:'demo-owner'}).waitFor({timeout:4000});
  await mate.page.waitForTimeout(500);
  assert.equal(await mate.page.locator('.canvas-held').count(),1,'the narrow window still holds the card');
  const list=page.getByRole('button',{name:'List',exact:true});
  await list.focus();
  await page.keyboard.press('Enter');
  await page.locator('.canvas-surface').waitFor({state:'detached',timeout:4000});
  await mate.page.locator('.canvas-held').waitFor({state:'detached',timeout:6000});
  await page.mouse.up();
  await list.focus();
  await page.keyboard.press('Enter');
  await page.setViewportSize({width:1440,height:900});

  // Leaving: the owner's face for the teammate goes when their page closes.
  await mate.page.close();
  await mateFace.waitFor({state:'detached',timeout:5000});
},{canvas:true,viewport:{width:1440,height:900}});
