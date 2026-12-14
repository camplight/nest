// Devices, theme and scale (Task 12): phone canvas and list, tablet pinch, light and dark contrast, 150 cards and reload,
// on the real engine, API and WS. Synthetic data.
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {Page} from 'playwright';
import {agentName,runChatTest,type ChatHarness,settledBox} from '../support/chat-harness';

async function call<T>(h:ChatHarness,method:string,path:string,body?:unknown,cookie=h.cookie):Promise<T>{
  const response=await fetch(h.apiUrl+path,{method,headers:{cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response.ok)throw Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.status===204?undefined as T:await response.json() as T;
}
/** Runs `task` over `items`, `size` at a time, so seeding stays quick without flooding the engine. */
async function inBatches<T,R>(items:T[],size:number,task:(item:T,index:number)=>Promise<R>):Promise<R[]>{
  const results:R[]=[];
  for(let i=0;i<items.length;i+=size)results.push(...await Promise.all(items.slice(i,i+size).map((item,j)=>task(item,i+j))));
  return results;
}
const newProject=(h:ChatHarness,name:string,agents:string[]=[agentName])=>call<{id:string;channelId:string}>(h,'POST','/api/projects',
  {id:crypto.randomUUID(),name,description:'Synthetic test project',members:agents.map(subscriberId=>({subscriberType:'AGENT',subscriberId}))});
const newCanvas=async(h:ChatHarness,name:string)=>(await call<{id:string}>(h,'POST','/api/canvases',{id:crypto.randomUUID(),name})).id;
const newArea=(h:ChatHarness,canvasId:string,area:{title:string;x:number;y:number;w:number;h:number})=>
  call(h,'POST',`/api/canvases/${canvasId}/areas`,{id:crypto.randomUUID(),...area});
const cardAt=(page:Page,channelId:string)=>page.locator(`.canvas-card[data-channel-id="${channelId}"]`);
const zoomLabel=(page:Page)=>page.getByLabel('Zoom level',{exact:true});
async function shareWith(h:ChatHarness,canvasId:string,username:string,role:'edit'|'view'){
  const humans=await call<{id:string;username:string}[]>(h,'GET','/api/humans');
  const {canvas}=await call<{canvas:{version:number}}>(h,'GET',`/api/canvases/${canvasId}/board`);
  await call(h,'PUT',`/api/canvases/${canvasId}/members`,{visibility:'shared',members:[{humanId:humans.find(p=>p.username===username)!.id,role}],version:canvas.version});
}
/** Fixture: a turn that began 25 minutes ago with no later agent signal, while Pip keeps running (as in cards.ts). */
async function quietTurn(h:ChatHarness,channelId:string){
  const trigger=await h.emit('message.created',{text:'Synthetic trigger'},{source:'human:demo-owner',channelId});
  const turn=await h.emit('agent.turn.started',{triggerEventId:trigger.id},{source:`agent:${agentName}`,channelId});
  h.engineDb.prepare('UPDATE events SET created_at=? WHERE id IN (?,?)').run(Date.now()-25*60_000-5_000,trigger.id,turn.id);
  const at=Date.now();
  h.engineDb.prepare("UPDATE agents SET desired_state='RUNNING', runtime_state='RUNNING', last_heartbeat_at=?, updated_at=? WHERE name=?").run(at,at,agentName);
}
async function failedTurn(h:ChatHarness,channelId:string){
  const trigger=await h.emit('message.created',{text:'Synthetic trigger'},{source:'human:demo-owner',channelId});
  await h.emit('agent.turn.started',{triggerEventId:trigger.id},{source:`agent:${agentName}`,channelId});
  await h.emit('agent.turn.failed',{triggerEventId:trigger.id,error:'Synthetic failure'},{source:`agent:${agentName}`,channelId});
}
async function useTheme(page:Page,theme:'light'|'dark'){
  await page.evaluate(value=>localStorage.setItem('nest-theme',value),theme);
  await page.reload();
  await page.waitForFunction(value=>document.documentElement.dataset.theme===value,theme);
}

/** tsx names inner functions with an `__name` helper that a page script does not have. */
const keepNames=(page:Page)=>page.evaluate('globalThis.__name??=(fn=>fn)');

type Contrast={text:string;ratio:number;color:string;background:string};
/**
 * The contrast of every visible text run in the mounted cards, from computed styles: the text colour is
 * composited over the stack of ancestor backgrounds on a 1×1 canvas, then compared by WCAG relative luminance.
 */
async function cardContrasts(page:Page,roots='.canvas-card'):Promise<Contrast[]>{
  await keepNames(page);
  return page.evaluate(roots=>{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
    const paint=(colors:string[])=>{
      ctx.clearRect(0,0,1,1);ctx.fillStyle='#ffffff';ctx.fillRect(0,0,1,1);
      for(const color of colors){ctx.fillStyle='#010203';ctx.fillStyle=color;ctx.fillRect(0,0,1,1);}
      const [r,g,b]=ctx.getImageData(0,0,1,1).data;return [r,g,b];
    };
    const luminance=(rgb:number[])=>{
      const [r,g,b]=rgb.map(v=>{const c=v/255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;});
      return 0.2126*r+0.7152*g+0.0722*b;
    };
    const results:Contrast[]=[];
    for(const card of document.querySelectorAll<HTMLElement>(roots)){
      for(const element of [card,...card.querySelectorAll<HTMLElement>('*')]){
        // An input's text is its value (the webhook's name and URL).
        const text=(element instanceof HTMLInputElement?element.value:[...element.childNodes].filter(node=>node.nodeType===Node.TEXT_NODE).map(node=>node.textContent??'').join('')).trim();
        if(!text)continue;
        const box=element.getBoundingClientRect(),style=getComputedStyle(element);
        if(box.width<=1||box.height<=1||style.visibility!=='visible')continue;
        const layers:string[]=[];
        for(let node:HTMLElement|null=element;node;node=node.parentElement){
          const background=getComputedStyle(node).backgroundColor;
          if(background&&background!=='rgba(0, 0, 0, 0)'&&background!=='transparent')layers.unshift(background);
        }
        const back=paint(layers),fore=paint([...layers,style.color]);
        const [a,b]=[luminance(back),luminance(fore)].sort((x,y)=>y-x);
        results.push({text:text.slice(0,40),ratio:Math.round((a+0.05)/(b+0.05)*100)/100,color:style.color,background:layers.at(-1)??'none'});
      }
    }
    return results;
  },roots);
}
async function assertContrast(page:Page,what:string,expect:string[],roots?:string){
  const all=await cardContrasts(page,roots);
  for(const text of expect)assert.ok(all.some(item=>item.text.startsWith(text)),`${what}: measured "${text}" (${JSON.stringify(all.map(i=>i.text))})`);
  const low=all.filter(item=>item.ratio<4.5);
  assert.deepEqual(low,[],`${what}: card text below 4.5:1`);
  return Math.min(...all.map(item=>item.ratio));
}

await runChatTest('canvas devices: a phone shows the canvas without zoom buttons or legend, opens chats and the drawer at screen width, and pinches',async h=>{
  const {page,base}=h;
  await newProject(h,'Synthetic loose chat');
  const id=await newCanvas(h,'Phone canvas');
  await newArea(h,id,{title:'Launch content',x:0,y:0,w:900,h:500});
  await call(h,'POST',`/api/canvases/${id}/cards`,{cards:[{channelId:h.project.channelId,x:60,y:80}]});
  await page.goto(`${base}/?view=canvas&canvas=${id}`);
  const card=cardAt(page,h.project.channelId);
  await card.waitFor();
  assert.equal(await page.locator('.canvas-phone').count(),0,'the canvas, not the list, by default');
  assert.equal(await page.locator('.canvas-zoom, .canvas-legend').count(),0,'no zoom buttons or legend on a phone');
  await page.locator('.canvas-tray').waitFor();
  await page.getByRole('region',{name:'Start a chat',exact:true}).waitFor();
  const listToggle=page.getByRole('button',{name:'List',exact:true});
  assert.equal(await listToggle.getAttribute('aria-pressed'),'false');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal page scroll at 390 px');

  // Tapping a card opens its chat in place, over the whole body.
  await card.locator('.canvas-card-title').tap();
  const chat=page.locator('.canvas-chat');
  await chat.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('chat'),h.project.channelId);
  const chatBox=(await chat.boundingBox())!,bodyBox=(await page.locator('.canvas-body').boundingBox())!;
  assert.ok(Math.abs(chatBox.width-bodyBox.width)<=1&&Math.abs(chatBox.height-bodyBox.height)<=1,`the chat fills the body: ${JSON.stringify(chatBox)} vs ${JSON.stringify(bodyBox)}`);
  assert.equal(await page.locator('.canvas-chat').count(),1,'one chat at a time');
  assert.equal(await chat.getByRole('button',{name:'Split screen',exact:true}).count(),0,'no split screen on a phone');

  // The Loose chats toggle closes the chat, then opens the drawer across the screen.
  const toggle=page.locator('.canvas-loose-button');
  await toggle.tap();
  await chat.waitFor({state:'detached'});
  const drawer=page.locator('.canvas-drawer');
  await drawer.getByRole('button',{name:/Synthetic loose chat/}).first().waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'),'true');
  const drawerBox=(await drawer.boundingBox())!,shownBody=(await page.locator('.canvas-body').boundingBox())!;
  assert.ok(Math.abs(drawerBox.width-(shownBody.width-32))<=1,`the drawer takes the screen width: ${drawerBox.width} in ${shownBody.width}`);
  await drawer.getByRole('button',{name:'Close',exact:true}).tap();
  await drawer.waitFor({state:'detached'});

  // List swaps in the list, remembered across a reload; pressed again, the canvas is back.
  await listToggle.tap();
  const list=page.getByRole('region',{name:'Canvas list',exact:true});
  await list.waitFor();
  assert.equal(await listToggle.getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('.canvas-surface').count(),0,'the list replaces the canvas');
  await page.reload();
  await list.waitFor();
  assert.equal(await page.getByRole('button',{name:'List',exact:true}).getAttribute('aria-pressed'),'true','the choice is remembered');
  await page.getByRole('button',{name:'List',exact:true}).tap();
  await card.waitFor();
  assert.equal(await page.locator('.canvas-phone').count(),0);

  // A two-finger pinch zooms the canvas, as on a tablet.
  const world=page.locator('.canvas-world');
  const scale=async()=>Number(/scale\(([^)]+)\)/.exec(await world.getAttribute('style')??'')?.[1]??Number.NaN);
  const before=await scale();
  const surface=(await page.locator('.canvas-surface').boundingBox())!;
  const cx=Math.round(surface.x+surface.width/2),cy=Math.round(surface.y+surface.height/3);
  const cdp=await page.context().newCDPSession(page);
  const touch=(type:'touchStart'|'touchMove'|'touchEnd',spread:number)=>cdp.send('Input.dispatchTouchEvent',{type,
    touchPoints:type==='touchEnd'?[]:[{x:cx-spread,y:cy,id:0},{x:cx+spread,y:cy,id:1}]});
  await touch('touchStart',30);
  for(const spread of [36,42,48,54])await touch('touchMove',spread);
  await touch('touchEnd',0);
  for(let i=0;i<50&&await scale()===before;i++)await page.waitForTimeout(100);
  const after=await scale();
  assert.ok(Math.abs(after-before*1.8)<=before*0.2,`pinch zoom: ${before} -> ${after}`);
  assert.equal(await page.locator('.canvas-chat').count(),0,'a pinch opens no chat');
},{canvas:true,viewport:{width:390,height:844},hasTouch:true});

await runChatTest('canvas devices: a phone\'s List toggle shows the list with areas, needs you and loose chats, and opens chats full screen',async h=>{
  const {page,base}=h;
  const hidden=(await call<{id:string}>(h,'POST','/api/channels',{name:'Hidden roadmap rehearsal',visibility:'PRIVATE'})).id;
  const placed=await newProject(h,'Synthetic placed chat');
  const loose=await newProject(h,'Synthetic loose chat');
  const id=await newCanvas(h,'Phone launch');
  await newArea(h,id,{title:'Launch content',x:0,y:0,w:900,h:500});
  await newArea(h,id,{title:'Review',x:1200,y:0,w:600,h:500});
  await call(h,'POST',`/api/canvases/${id}/cards`,{cards:[
    {channelId:h.project.channelId,x:60,y:80},{channelId:placed.channelId,x:400,y:80},
    {channelId:hidden,x:1260,y:80},
  ]});
  const mate=await h.loginAs('mate');
  await shareWith(h,id,'mate','view');
  // Canvas access opened every chat on it to the mate; taken out of the hidden one, its card stays private.
  await call(h,'POST',`/api/channels/${hidden}/unsubscribe`,{subscriberType:'HUMAN',subscriberId:'mate'});

  await page.goto(`${base}/?view=canvas&canvas=${id}`);
  // A phone shows the canvas first; List swaps in the list.
  await page.locator('.canvas-surface').waitFor();
  await page.getByRole('button',{name:'List',exact:true}).tap();
  const list=page.getByRole('region',{name:'Canvas list',exact:true});
  await list.waitFor();
  assert.equal(await page.locator('.canvas-surface').count(),0,'no free canvas in the list');
  assert.equal(await page.locator('.canvas-drawer, .canvas-tray').count(),0,'no open Loose chats drawer or agent tray in the list');
  assert.equal(await page.locator('[data-drag]').count(),0,'nothing to drag in the list');
  const tabs=list.getByRole('tablist',{name:'Sections',exact:true});
  assert.deepEqual(await tabs.getByRole('tab').evaluateAll(els=>els.map(el=>el.firstChild?.textContent)),['Areas','Needs you','Loose chats']);
  assert.equal(await tabs.getByRole('tab',{name:/^Areas/}).getAttribute('aria-selected'),'true','Areas is the first segment');
  // The bottom box stays.
  await page.getByRole('region',{name:'Start a chat',exact:true}).waitFor();

  // Areas expand to their chats; a chat outside every area is listed after them.
  const area=list.getByRole('button',{name:/^Launch content/});
  assert.equal(await area.getAttribute('aria-expanded'),'false');
  await area.tap();
  assert.equal(await area.getAttribute('aria-expanded'),'true');
  const launch=list.getByRole('list',{name:'Chats in Launch content',exact:true});
  assert.deepEqual(await launch.getByRole('button').evaluateAll(els=>els.map(el=>el.querySelector('.canvas-phone-title')?.textContent)),['Synthetic chat project','Synthetic placed chat']);

  // Tapping a chat opens it in focus, over the whole body.
  await launch.getByRole('button',{name:/^Synthetic placed chat/}).tap();
  const chat=page.locator('.canvas-chat');
  await chat.waitFor();
  assert.equal(await chat.getAttribute('data-mode'),'focus');
  assert.equal(new URL(page.url()).searchParams.get('chat'),placed.channelId);
  const chatBox=(await chat.boundingBox())!,bodyBox=(await page.locator('.canvas-body').boundingBox())!;
  assert.ok(Math.abs(chatBox.width-bodyBox.width)<=1&&Math.abs(chatBox.height-bodyBox.height)<=1,`the chat fills the body: ${JSON.stringify(chatBox)} vs ${JSON.stringify(bodyBox)}`);
  await chat.getByRole('textbox',{name:'Message',exact:true}).waitFor();
  await chat.getByRole('button',{name:'Close',exact:true}).tap();
  await chat.waitFor({state:'detached'});
  await list.waitFor();

  // Loose chats lists the person's chats that are not on this canvas, and they open too.
  await tabs.getByRole('tab',{name:/^Loose chats/}).tap();
  const looseList=list.getByRole('list',{name:'Loose chats',exact:true});
  await looseList.getByRole('button',{name:/^Synthetic loose chat/}).waitFor();
  assert.equal(await looseList.getByRole('button',{name:/^Synthetic placed chat/}).count(),0,'a placed chat is not loose');
  await list.getByRole('searchbox',{name:'Search loose chats',exact:true}).fill('nothing matches this');
  assert.equal(await looseList.getByRole('button').count(),0,'the search filters the list');
  await list.getByRole('searchbox',{name:'Search loose chats',exact:true}).fill('loose');
  await looseList.getByRole('button',{name:/^Synthetic loose chat/}).tap();
  await chat.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('chat'),loose.channelId);
  await chat.getByRole('button',{name:'Close',exact:true}).tap();
  await chat.waitFor({state:'detached'});

  // The top bar's Loose chats toggle shrinks to its icon and count. The list has no drawer: the toggle selects the
  // list's own Loose chats segment and brings it into view.
  const toggle=page.locator('.canvas-loose-button');
  assert.equal(await toggle.locator('.canvas-loose-count').innerText(),'1');
  assert.equal(await toggle.locator('.canvas-loose-label').evaluate(el=>el.getBoundingClientRect().width<=1),true,'the label is visually hidden');
  assert.ok((await toggle.boundingBox())!.width<=72,'icon and count only');
  assert.equal(await toggle.getAttribute('aria-expanded'),null,'nothing to expand in the list');
  await tabs.getByRole('tab',{name:/^Areas/}).tap();
  await list.evaluate(el=>el.closest('.canvas-phone-stage')?.scrollTo?.(0,10_000));
  await toggle.tap();
  const looseTab=tabs.getByRole('tab',{name:/^Loose chats/});
  for(let i=0;i<50&&await looseTab.getAttribute('aria-selected')!=='true';i++)await page.waitForTimeout(100);
  assert.equal(await looseTab.getAttribute('aria-selected'),'true','the toggle selects Loose chats');
  assert.equal(await looseTab.evaluate(el=>document.activeElement===el),true,'focus moves to the tab');
  await looseList.getByRole('button',{name:/^Synthetic loose chat/}).waitFor();
  const tabsBox=(await tabs.boundingBox())!,shown=(await page.locator('.canvas-body').boundingBox())!;
  assert.ok(tabsBox.y>=shown.y-1&&tabsBox.y<shown.y+shown.height,`the segments are in view: ${JSON.stringify(tabsBox)}`);
  assert.equal(await page.locator('.canvas-drawer').count(),0,'no second, full-screen drawer');
  // With a chat open over the list, the toggle closes it first, then shows the segment.
  await looseList.getByRole('button',{name:/^Synthetic loose chat/}).tap();
  await chat.waitFor();
  await toggle.tap();
  await chat.waitFor({state:'detached'});
  assert.equal(new URL(page.url()).searchParams.get('chat'),null,'the chat closed');
  assert.equal(await looseTab.getAttribute('aria-selected'),'true');
  for(let i=0;i<50&&!await looseTab.evaluate(el=>document.activeElement===el);i++)await page.waitForTimeout(100);
  assert.equal(await looseTab.evaluate(el=>document.activeElement===el),true,'focus is on the Loose chats tab, not lost under the chat');

  // Needs you lists a real mention from the mate, and opens its chat.
  await tabs.getByRole('tab',{name:/^Needs you/}).tap();
  assert.equal(await list.getByText('Nothing needs you right now.',{exact:true}).count(),1);
  const sent=await mate.page.evaluate(async channelId=>(await fetch('/api/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
    id:crypto.randomUUID(),channelId,text:'@demo-owner please check the plan',mentions:[{kind:'HUMAN',name:'demo-owner',start:0,end:11}],attachments:[]})})).status,h.project.channelId);
  assert.equal(sent,201);
  const needs=list.getByRole('list',{name:'Needs you',exact:true});
  const item=needs.getByRole('button').first();
  await item.waitFor();
  assert.match(await item.innerText(),/Synthetic chat project/);
  assert.match(await item.innerText(),/mate/);
  await item.tap();
  await chat.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('chat'),h.project.channelId);
  await chat.getByRole('button',{name:'Close',exact:true}).tap();
  await chat.waitFor({state:'detached'});

  // The Menu button opens the sidebar, as in the other views.
  await page.getByRole('button',{name:'Menu',exact:true}).tap();
  await page.locator('.sidebar-mobile-open').waitFor({state:'visible'});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal page scroll at 390 px');

  // A viewer who is not in a chat sees it as a private row that never opens.
  await mate.page.goto(`${base}/?view=canvas&canvas=${id}`);
  await mate.page.getByRole('button',{name:'List',exact:true}).tap();
  const theirs=mate.page.getByRole('region',{name:'Canvas list',exact:true});
  await theirs.waitFor();
  await theirs.getByRole('button',{name:/^Review/}).tap();
  const review=theirs.getByRole('list',{name:'Chats in Review',exact:true});
  const locked=review.getByRole('listitem').first();
  await locked.waitFor();
  assert.match(await locked.innerText(),/Private chat/);
  assert.match(await locked.innerText(),/demo-owner/);
  assert.equal(await locked.getByRole('button').count(),0,'a locked row has nothing to tap');
  assert.equal(await mate.page.getByText('Hidden roadmap rehearsal').count(),0,'the title stays hidden');
  await locked.tap();
  await mate.page.waitForTimeout(200);
  assert.equal(await mate.page.locator('.canvas-chat').count(),0,'a locked row never opens');
},{canvas:true,viewport:{width:390,height:844},hasTouch:true});

await runChatTest('canvas devices: a tablet keeps the surface and a pinch zooms',async h=>{
  const {page,base}=h;
  const id=await newCanvas(h,'Tablet launch');
  await call(h,'POST',`/api/canvases/${id}/cards`,{cards:[{channelId:h.project.channelId,x:120,y:120}]});
  await page.goto(`${base}/?view=canvas&canvas=${id}`);
  await cardAt(page,h.project.channelId).waitFor();
  assert.equal(await page.locator('.canvas-phone').count(),0,'no phone list at 1024 px');
  await zoomLabel(page).waitFor();
  const before=Number.parseInt(await zoomLabel(page).textContent()??'',10);
  const surface=(await page.locator('.canvas-surface').boundingBox())!;
  const cx=Math.round(surface.x+surface.width/2),cy=Math.round(surface.y+surface.height/2);
  const cdp=await page.context().newCDPSession(page);
  const touch=(type:'touchStart'|'touchMove'|'touchEnd',spread:number)=>cdp.send('Input.dispatchTouchEvent',{type,
    touchPoints:type==='touchEnd'?[]:[{x:cx-spread,y:cy,id:0},{x:cx+spread,y:cy,id:1}]});
  await touch('touchStart',40);
  for(const spread of [48,56,63,70])await touch('touchMove',spread);
  await touch('touchEnd',0);
  await page.waitForFunction(label=>document.querySelector('[aria-label="Zoom level"]')?.textContent!==label,`${before}%`);
  const after=Number.parseInt(await zoomLabel(page).textContent()??'',10);
  assert.ok(Math.abs(after-before*1.75)<=10,`pinch zoom: ${before}% -> ${after}%`);
},{canvas:true,viewport:{width:1024,height:768},hasTouch:true});

await runChatTest('canvas devices: card text keeps 4.5:1 contrast in light and dark, and focus shows in forced colours',async h=>{
  const {page,base}=h;
  const hidden=(await call<{id:string}>(h,'POST','/api/channels',{name:'Hidden roadmap rehearsal',visibility:'PRIVATE'})).id;
  const failing=await newProject(h,'Synthetic failing chat');
  const id=await newCanvas(h,'Theme launch');
  await newArea(h,id,{title:'Launch content',x:0,y:0,w:1000,h:420});
  await call(h,'POST',`/api/canvases/${id}/cards`,{cards:[
    {channelId:h.project.channelId,x:40,y:80},{channelId:failing.channelId,x:360,y:80},{channelId:hidden,x:680,y:80},
  ]});
  await quietTurn(h,h.project.channelId);
  await failedTurn(h,failing.channelId);
  const {fileId}=await h.upload('synthetic-brief.txt',new TextEncoder().encode('Synthetic brief'),'text/plain');
  assert.equal((await h.post('/api/messages',{id:crypto.randomUUID(),channelId:h.project.channelId,text:'Synthetic brief attached',mentions:[],
    attachments:[{fileId,name:'synthetic-brief.txt',mime:'text/plain'}]})).ok,true);
  const mate=await h.loginAs('mate');
  await shareWith(h,id,'mate','view');
  // Canvas access opened every chat on it to the mate; taken out of the hidden one, its card stays private.
  await call(h,'POST',`/api/channels/${hidden}/unsubscribe`,{subscriberType:'HUMAN',subscriberId:'mate'});
  // The mate joins the failing chat and mentions the owner there: its card gets the coral Needs you pill.
  assert.equal((await h.post(`/api/channels/${failing.channelId}/subscribe`,{subscriberType:'HUMAN',subscriberId:'mate'})).ok,true);
  const mentioned=await mate.page.evaluate(async channelId=>(await fetch('/api/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
    id:crypto.randomUUID(),channelId,text:'@demo-owner pick a hook',mentions:[{kind:'HUMAN',name:'demo-owner',start:0,end:11}],attachments:[]})})).status,failing.channelId);
  assert.equal(mentioned,201);
  // A paused link from the failing chat to the quiet one: its label and the Hand-off popover's headings use the faint text.
  const link=await call<{id:string;version:number}>(h,'POST','/api/flows/links',{id:crypto.randomUUID(),from:failing.channelId,to:h.project.channelId});
  await call(h,'PATCH',`/api/flows/links/${link.id}`,{on:false,version:link.version});
  // Schedules (Task 11): a live badge on the quiet card, a paused one on the failing card.
  await call(h,'POST','/api/flows/schedules',{id:crypto.randomUUID(),channelId:h.project.channelId,agent:agentName,prompt:'Synthetic recap',rule:{kind:'weekly',days:[0],time:'09:00'},timezone:'UTC'});
  const off=await call<{id:string;version:number}>(h,'POST','/api/flows/schedules',{id:crypto.randomUUID(),channelId:failing.channelId,agent:agentName,prompt:'Synthetic check',rule:{kind:'weekdays',time:'08:00'},timezone:'UTC'});
  await call(h,'PATCH',`/api/flows/schedules/${off.id}`,{on:false,version:off.version});
  // A webhook (Task 13) on the quiet chat: its strip, and in its popover the name, the URL and the once-only note.
  await call(h,'POST','/api/flows/triggers',{id:crypto.randomUUID(),channelId:h.project.channelId,agent:agentName,prompt:'Synthetic triage',label:'Synthetic hook'});

  await page.goto(`${base}/?view=canvas&canvas=${id}`);
  const ratios:Record<string,number>={};
  for(const theme of ['dark','light'] as const){
    await useTheme(page,theme);
    const quiet=cardAt(page,h.project.channelId);
    await quiet.getByText('quiet for 25 min',{exact:true}).waitFor();
    await cardAt(page,failing.channelId).getByText('ran into an error',{exact:true}).waitFor();
    await quiet.getByRole('link',{name:'synthetic-brief.txt',exact:true}).waitFor();
    await quiet.locator('.canvas-card-activity').waitFor();
    await cardAt(page,failing.channelId).locator('.canvas-card-need').getByText('mate: @demo-owner pick a hook',{exact:true}).waitFor();
    ratios[`owner ${theme}`]=await assertContrast(page,`owner, ${theme}`,['Synthetic chat project','quiet for 25 min','ran into an error','synthetic-brief.txt','Nudge Pip','mate: @demo-owner','Open']);
    const paused=page.locator('.canvas-world > .lab.off');
    await paused.waitFor();
    ratios[`paused label ${theme}`]=await assertContrast(page,`paused label, ${theme}`,['results · paused'],'.canvas-world > .lab.off');
    // A DOM click: the label sits in the narrow gap between two cards here.
    await paused.evaluate(el=>(el as HTMLElement).click());
    await page.locator('.canvas-flow-pop .iv-l').first().waitFor();
    ratios[`hand-off headings ${theme}`]=await assertContrast(page,`hand-off headings, ${theme}`,['What passes along','When','Who picks it up','Name on the line'],'.canvas-flow-pop .iv-l');
    await page.keyboard.press('Escape');
    await page.locator('.canvas-flow-pop').waitFor({state:'detached'});
    // The schedule badges (live and paused), the open chat's strip, and the clock popover's selected day.
    await cardAt(page,failing.channelId).locator('.sch.off').waitFor();
    ratios[`schedule badges ${theme}`]=await assertContrast(page,`schedule badges, ${theme}`,['Mon 09:00','Weekdays 08:00'],'.canvas-card .sch');
    await page.getByRole('button',{name:'Open chat Synthetic chat project',exact:true}).click();
    const sheet=page.getByRole('dialog',{name:'Open chat Synthetic chat project',exact:true});
    await sheet.locator('.cfg > summary').waitFor();
    // Setup stays open once opened (the first theme's pass leaves it so).
    if(!await sheet.locator('.cfg').evaluate(el=>(el as HTMLDetailsElement).open))await sheet.locator('.cfg > summary').click();
    await sheet.locator('.sch-strip').first().waitFor();
    await sheet.locator('.sch-strip[data-trigger-id]').waitFor();
    ratios[`schedule strip ${theme}`]=await assertContrast(page,`schedule strip, ${theme}`,['Every Monday at 09:00','When the webhook is called'],'.canvas-chat .sch-strip');
    // The webhook's popover after Rotate URL: the full URL in the monospace input, Copy and the note.
    await sheet.locator('.sch-strip[data-trigger-id]').getByRole('button',{name:'Edit',exact:true}).click();
    await page.getByRole('dialog',{name:'Edit schedule',exact:true}).getByRole('button',{name:'Rotate URL',exact:true}).click();
    await page.locator('.canvas-sched-pop .sched-hook-note').waitFor();
    ratios[`webhook ${theme}`]=await assertContrast(page,`webhook, ${theme}`,['Synthetic hook','http://','Copy','Copy it now. It is shown only once.'],'.canvas-sched-pop .sched-when');
    await page.keyboard.press('Escape');
    await page.locator('.canvas-sched-pop').waitFor({state:'detached'});
    await sheet.getByRole('button',{name:'Schedule or trigger: run this on a timer or when something happens',exact:true}).click();
    await page.locator('.canvas-sched-pop .days button.on').waitFor();
    ratios[`selected day ${theme}`]=await assertContrast(page,`selected day, ${theme}`,['Mon'],'.canvas-sched-pop .days button.on');
    await page.keyboard.press('Escape');
    await page.locator('.canvas-sched-pop').waitFor({state:'detached'});
    // Closed from the keyboard, so the forced-colours check below still sees keyboard focus (:focus-visible).
    await page.keyboard.press('Escape');
    await sheet.waitFor({state:'detached'});
    // The bottom box's typed-repeat chip (Task 12): its rule and its ✕.
    const dockBox=page.getByRole('region',{name:'Start a chat',exact:true}).getByRole('textbox',{name:'Message',exact:true});
    await dockBox.fill('every Monday at 9 post the recap');
    await page.locator('.project-start-dock .pchip.sch2').waitFor();
    ratios[`typed repeat ${theme}`]=await assertContrast(page,`typed repeat, ${theme}`,['Every Monday at 09:00','✕'],'.project-start-dock .pchip.sch2');
    await dockBox.fill('');

    await useTheme(mate.page,theme);
    await mate.page.goto(`${base}/?view=canvas&canvas=${id}`);
    await cardAt(mate.page,hidden).getByText('Private chat',{exact:true}).waitFor();
    ratios[`viewer ${theme}`]=await assertContrast(mate.page,`viewer, ${theme}`,['Private chat','Owner: demo-owner']);
  }
  console.log(`contrast minimums: ${JSON.stringify(ratios)}`);

  // In forced colours the card's focus ring (a box-shadow) is dropped; an outline must remain.
  await page.emulateMedia({forcedColors:'active'});
  await cardAt(page,h.project.channelId).locator('.canvas-card-open').focus();
  const ring=await cardAt(page,h.project.channelId).evaluate(el=>{const s=getComputedStyle(el);return {style:s.outlineStyle,width:s.outlineWidth};});
  assert.equal(ring.style,'solid',`the focused card keeps an outline in forced colours: ${JSON.stringify(ring)}`);
  assert.notEqual(ring.width,'0px');
},{canvas:true,flows:true,viewport:{width:1440,height:900},colorScheme:'dark'});

// The scale fixture: 6 areas in 3 columns × 2 rows, each holding 25 chats in a 5 × 5 grid.
const COLUMNS=5,STEP={x:300,y:200},PAD=48,TOP=96,AREA={w:PAD+(COLUMNS-1)*STEP.x+280+PAD,h:TOP+4*STEP.y+160+PAD},GAP=400;
const MIN_FPS=30,PAN_MS=2000;
/** A scripted wheel pan on the surface for `ms`, measured by requestAnimationFrame timestamps in the page. */
async function panFps(page:Page,ms:number){
  await keepNames(page);
  return page.evaluate(async duration=>{
    const surface=document.querySelector<HTMLElement>('.canvas-surface')!;
    const r=surface.getBoundingClientRect();
    const times:number[]=[];
    await new Promise<void>(resolve=>{
      const step=(time:number)=>{
        times.push(time);
        surface.dispatchEvent(new WheelEvent('wheel',{deltaX:10,deltaY:3,clientX:r.left+r.width/2,clientY:r.top+r.height/2,bubbles:true,cancelable:true}));
        if(time-times[0]<duration)requestAnimationFrame(step);else resolve();
      };
      requestAnimationFrame(step);
    });
    return {frames:times.length,fps:(times.length-1)/((times.at(-1)!-times[0])/1000)};
  },ms);
}

await runChatTest('canvas devices: 150 cards and 30 agents stay culled, smooth and fit',async h=>{
  const {page,base}=h;
  const started=Date.now();
  const workspace=mkdtempSync(join(realpathSync(tmpdir()),'nest-canvas-scale-'));
  const agents=[agentName,...Array.from({length:29},(_,i)=>`Scale${String(i+1).padStart(2,'0')}`)];
  await inBatches(agents.slice(1),10,name=>call(h,'POST','/api/agents',{name,icon:'pip',visibility:'PUBLIC',modelId:'wrapped:none',workspacePath:join(workspace,name)}));
  const chats=await inBatches(Array.from({length:150},(_,i)=>i),10,i=>newProject(h,`Scale chat ${String(i+1).padStart(3,'0')}`,[agents[i%30],agents[(i+11)%30]]));
  const id=await newCanvas(h,'Scale launch');
  const areaNames=['Alpha','Bravo','Charlie','Delta','Echo','Foxtrot'].map(name=>`Zone ${name}`);
  const origin=(a:number)=>({x:(a%3)*(AREA.w+GAP),y:Math.floor(a/3)*(AREA.h+GAP)});
  for(const [a,title] of areaNames.entries())await newArea(h,id,{title,...origin(a),...AREA});
  const cards=chats.map((chat,i)=>{
    const a=Math.floor(i/25),n=i%25,o=origin(a);
    return {channelId:chat.channelId,x:o.x+PAD+(n%COLUMNS)*STEP.x,y:o.y+TOP+Math.floor(n/COLUMNS)*STEP.y};
  });
  await inBatches([cards.slice(0,100),cards.slice(100)],1,batch=>call(h,'POST',`/api/canvases/${id}/cards`,{cards:batch}));
  const board=await call<{cards:unknown[];areas:unknown[]}>(h,'GET',`/api/canvases/${id}/board`);
  assert.equal(board.cards.length,150);assert.equal(board.areas.length,6);
  console.log(`scale fixture seeded in ${Date.now()-started} ms`);

  // The Loose chats drawer starts closed and floats over the canvas, so the surface has the width of a mid-range laptop screen.
  await page.goto(`${base}/?view=canvas&canvas=${id}`);
  await page.locator('.canvas-area').first().waitFor();

  // Fit to one area (search for it, as a person would): culling keeps the rest unmounted.
  // The canvas toolbar's Search (the sidebar has one too) opens search on its This canvas tab.
  await page.locator('.canvas-tools').getByRole('button',{name:'Search',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Search',exact:true});
  await page.keyboard.type('Zone Echo');
  await dialog.getByRole('group',{name:'This canvas',exact:true}).getByRole('option',{name:/Zone Echo/}).first().waitFor();
  await page.keyboard.press('Enter');
  await dialog.waitFor({state:'detached'});
  const echo=page.locator('[aria-label="Area Zone Echo"]');
  await page.waitForFunction(()=>{
    const area=document.querySelector('[aria-label="Area Zone Echo"]'),surface=document.querySelector('.canvas-surface');
    if(!area||!surface)return false;
    const a=area.getBoundingClientRect(),s=surface.getBoundingClientRect();
    return a.left>=s.left&&a.right<=s.right&&a.top>=s.top&&a.bottom<=s.bottom&&(a.width>=s.width*0.7||a.height>=s.height*0.7);
  });
  await page.waitForTimeout(500);
  const mounted=await page.locator('.canvas-card').count();
  console.log(`fit to one area at ${await zoomLabel(page).textContent()}: ${mounted} of 150 cards mounted`);
  assert.ok(mounted>=25,`the area's own 25 cards are mounted: ${mounted}`);
  assert.ok(mounted<60,`fewer than 60 cards mounted at fit-to-area: ${mounted}`);
  assert.ok(await echo.isVisible());

  // A scripted 2 s pan keeps at least 30 frames a second.
  const before=await page.locator('.canvas-world').getAttribute('style');
  const pan=await panFps(page,PAN_MS);
  console.log(`pan at fit-to-area: ${pan.fps.toFixed(1)} fps over ${pan.frames} frames`);
  assert.notEqual(await page.locator('.canvas-world').getAttribute('style'),before,'the pan moved the canvas');
  assert.ok(pan.fps>=MIN_FPS,`pan averages ${pan.fps.toFixed(1)} fps (at least ${MIN_FPS})`);

  // Fit shows every area at once.
  await page.getByRole('button',{name:'Fit',exact:true}).click();
  await page.waitForTimeout(300);
  const frame=(await page.locator('.canvas-surface').boundingBox())!;
  for(const title of areaNames){
    const b=await page.locator(`[aria-label="Area ${title}"]`).boundingBox();
    assert.ok(b,`${title} is mounted after Fit`);
    assert.ok(b.x>=frame.x-1&&b.y>=frame.y-1&&b.x+b.width<=frame.x+frame.width+1&&b.y+b.height<=frame.y+frame.height+1,`${title} inside the surface after Fit: ${JSON.stringify(b)} in ${JSON.stringify(frame)}`);
  }
  const atFit=await page.locator('.canvas-card').count();
  const wide=await panFps(page,PAN_MS);
  console.log(`Fit at ${await zoomLabel(page).textContent()}: ${atFit} cards mounted; pan ${wide.fps.toFixed(1)} fps over ${wide.frames} frames`);
  assert.ok(wide.fps>=MIN_FPS,`pan at Fit averages ${wide.fps.toFixed(1)} fps (at least ${MIN_FPS})`);
},{canvas:true,viewport:{width:1440,height:900}});

await runChatTest('canvas devices: a reload restores the view position and the open chat',async h=>{
  const {page,base}=h;
  const id=await newCanvas(h,'Reload launch');
  await call(h,'POST',`/api/canvases/${id}/cards`,{cards:[{channelId:h.project.channelId,x:300,y:200}]});
  await page.goto(`${base}/?view=canvas&canvas=${id}`);
  const card=cardAt(page,h.project.channelId);
  await card.waitFor();
  await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  const surface=(await page.locator('.canvas-surface').boundingBox())!;
  await page.mouse.move(surface.x+surface.width/2,surface.y+surface.height/2);
  await page.mouse.wheel(-137,-61);
  const me=await call<{id:string}>(h,'GET','/api/auth/me');
  const key=`nest-canvas-view:${me.id}:${id}`;
  // The view is written shortly after it settles; wait for the panned one.
  await page.waitForFunction(storageKey=>{const v=JSON.parse(localStorage.getItem(storageKey)??'null');return v&&v.zoom>1&&v.x!==0;},key);
  await page.waitForTimeout(400);
  const zoom=await zoomLabel(page).textContent(),before=(await card.boundingBox())!;
  assert.notEqual(zoom,'100%');
  await page.reload();
  await card.waitFor();
  assert.equal(await zoomLabel(page).textContent(),zoom,'the zoom is restored');
  await settledBox(card,box=>Math.abs(box.x-before.x)<=2&&Math.abs(box.y-before.y)<=2,`the card is where it was: ${JSON.stringify(before)}`);

  // Opening a chat window beside its card: at 125% the window is not fully on screen, so the view moves to show it at
  // 100% or less (docs/SPEC.md, chat windows); a reload restores the chat and that moved view.
  await card.locator('.canvas-card-title').click();
  const chat=page.locator('.canvas-chat');
  await chat.waitFor();
  // Polled from Node until the card stops moving (the camera has settled), rather than a fixed sleep.
  const steady=async()=>{
    let last='';
    for(let i=0;i<80;i++){const now=JSON.stringify(await card.boundingBox());if(now===last)return JSON.parse(now) as {x:number;y:number};last=now;await new Promise(r=>setTimeout(r,60));}
    throw Error('the card did not settle');
  };
  const opened=await steady();
  const openedZoom=await zoomLabel(page).textContent();
  assert.ok(Number.parseInt(openedZoom??'',10)<=100,`opening the window brings the view to 100% or less: ${openedZoom}`);
  // The saved view is the settled one on screen (saving trails the last move by a moment).
  await page.waitForFunction(storageKey=>{
    const v=JSON.parse(localStorage.getItem(storageKey)??'null'),m=/translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec((document.querySelector('.canvas-world') as HTMLElement|null)?.style.transform??'');
    return Boolean(v&&m&&Math.abs(v.x-Number(m[1]))<0.5&&Math.abs(v.y-Number(m[2]))<0.5);
  },key);
  await page.reload();
  await chat.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('chat'),h.project.channelId,'the open chat is restored');
  assert.equal(await chat.getAttribute('data-mode'),'focus');
  await card.waitFor();
  const after=await steady();
  assert.equal(await zoomLabel(page).textContent(),openedZoom,'the zoom is restored');
  assert.ok(Math.abs(after.x-opened.x)<=2&&Math.abs(after.y-opened.y)<=2,`the card is where it was: ${JSON.stringify(opened)} -> ${JSON.stringify(after)}`);
  const window=(await chat.boundingBox())!,cardBox=(await card.boundingBox())!;
  const beside=window.x>=cardBox.x+cardBox.width||window.x+window.width<=cardBox.x;
  assert.ok(beside&&window.y<=cardBox.y+2,`the restored window is beside its card: ${JSON.stringify(window)} by ${JSON.stringify(cardBox)}`);
},{canvas:true,viewport:{width:1440,height:900}});

await runChatTest('canvas top bar: one row with a long canvas name from 1024 px up, nothing overflowing',async h=>{
  const {page,base}=h;
  const name='Synthetic forty character canvas name xx';
  assert.equal(name.length,40);
  const id=await newCanvas(h,name);
  await call(h,'POST',`/api/canvases/${id}/cards`,{cards:[{channelId:h.project.channelId,x:120,y:120}]});
  await page.goto(`${base}/?view=canvas&canvas=${id}`);
  const heading=page.getByRole('heading',{name,exact:true});
  await heading.waitFor();
  assert.equal(await heading.getAttribute('title'),name,'the full name is the title');
  await page.getByRole('button',{name:'Needs you (0)',exact:true}).waitFor();
  // Scheduled sits before Search in the same row (Phase 3).
  await page.locator('.canvas-sched-button').waitFor();
  // The collapsed rail at three widths, then the expanded sidebar at 1440 (a narrower bar at the same window width).
  const cases:[number,string][]=[[1440,'rail'],[1280,'rail'],[1024,'rail'],[1440,'sidebar']];
  for(const [width,sidebar] of cases){
    if(sidebar==='sidebar'){
      await page.evaluate(()=>localStorage.setItem('nest-sidebar-collapsed-canvas','0'));
      await page.reload();
      await heading.waitFor();
      assert.ok((await page.locator('.canvas-view .workspace-topbar').boundingBox())!.x>150,'the sidebar is expanded');
    }
    await page.setViewportSize({width,height:900});
    // Wait for the layout at this width, polled from Node.
    const header=page.locator('.canvas-view .workspace-topbar');
    for(let i=0;i<50&&(await header.evaluate(el=>el.getBoundingClientRect().right))>width;i++)await new Promise(r=>setTimeout(r,50));
    const bar=await page.locator('.canvas-view .workspace-topbar').evaluate(header=>{
      const controls=[...header.querySelectorAll('button')].filter(el=>el.getClientRects().length>0).map(el=>{
        const box=el.getBoundingClientRect();
        return {name:el.getAttribute('aria-label')||el.textContent?.trim()||'',top:box.top,left:box.left,right:box.right,bottom:box.bottom};
      });
      const title=header.querySelector('.canvas-name')!.getBoundingClientRect();
      return {controls,title:{top:title.top,bottom:title.bottom,left:title.left,right:title.right},scroll:header.scrollWidth,client:header.clientWidth,
        page:document.documentElement.scrollWidth,inner:innerWidth};
    });
    const where=`at ${width} (${sidebar}): ${JSON.stringify(bar)}`;
    assert.ok(bar.controls.length>=7,`the canvas menu, Share, Context, Loose chats, Needs you, Scheduled and Search (the workspace controls moved to the sidebar) ${where}`);
    // The canvas's own 36 px buttons share their top edge; the name shares the row's centre.
    const top=bar.controls[0].top,middle=(top+bar.controls[0].bottom)/2;
    for(const control of bar.controls){
      assert.ok(Math.abs((control.top+control.bottom)/2-middle)<=2,`${control.name} shares the row ${where}`);
      if(control.bottom-control.top===bar.controls[0].bottom-top)assert.ok(Math.abs(control.top-top)<=2,`${control.name} lines up ${where}`);
    }
    assert.ok(Math.abs((bar.title.top+bar.title.bottom)/2-middle)<=2,`the canvas name sits in the row ${where}`);
    const boxes=[bar.title,...bar.controls].sort((a,b)=>a.left-b.left);
    for(let i=1;i<boxes.length;i++)assert.ok(boxes[i].left>=boxes[i-1].right-0.5,`nothing overlaps ${where}`);
    assert.ok(bar.scroll<=bar.client,`the bar does not overflow ${where}`);
    assert.ok(bar.page<=bar.inner,`the page does not scroll sideways ${where}`);
  }
},{canvas:true,flows:true,viewport:{width:1440,height:900}});
