// A chat opens on its canvas, or asks for access (Task 6); the owner answers in Needs you, and a mention of someone who
// cannot open the canvas offers to share it (Task 7). Sessions on the real engine, API and WS. Synthetic data.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import type {Page} from 'playwright';
import {runChatTest,type ChatHarness} from '../support/chat-harness';

async function call<T>(h:ChatHarness,method:string,path:string,body?:unknown):Promise<T>{
  const response=await fetch(h.apiUrl+path,{method,headers:{cookie:h.cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response.ok)throw Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.status===204?undefined as T:await response.json() as T;
}
const inPage=async<T>(page:Page,method:string,path:string,body?:unknown)=>page.evaluate(async([method,path,body])=>{
  const response=await fetch(path as string,{method:method as string,headers:{'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response.ok)throw Error(`${method} ${path}: ${response.status}`);
  return await response.json();
},[method,path,body] as const) as Promise<T>;
async function shot(page:Page,name:string){
  const dir=process.env.NEST_CHAT_SHOTS_DIR||join(tmpdir(),'nest-chat-ui-shots',basename(process.cwd()));
  mkdirSync(dir,{recursive:true});
  await page.screenshot({path:join(dir,`${name}.png`),fullPage:true});
  console.log(`  screenshot: ${join(dir,`${name}.png`)}`);
}

await runChatTest('canvas access: a chat opens on its canvas, or the person asks for access',async h=>{
  const {page,base}=h;
  const mate=await h.loginAs('mate');
  const payments=(await call<{id:string}>(h,'POST','/api/channels',{name:'Payments',visibility:'PRIVATE'})).id;
  await call(h,'POST',`/api/channels/${payments}/subscribe`,{subscriberType:'HUMAN',subscriberId:'mate'});
  const forum=(await call<{id:string}>(h,'POST','/api/canvases',{id:crypto.randomUUID(),name:'Forum'})).id;
  await call(h,'POST',`/api/canvases/${forum}/cards`,{cards:[{channelId:payments,x:120,y:120}]});
  const other=(await call<{id:string}>(h,'POST','/api/canvases',{id:crypto.randomUUID(),name:'Other'})).id;

  // The owner follows a chat link on another canvas: it switches to the canvas that holds the chat.
  await page.goto(`${base}/?view=canvas&canvas=${other}&chat=${payments}&mode=focus`);
  await page.waitForURL(url=>url.searchParams.get('canvas')===forum&&url.searchParams.get('chat')===payments);
  await page.locator('.canvas-chat').waitFor();
  await page.locator('.canvas-name').getByText('Forum',{exact:true}).waitFor();

  // The teammate is in the chat but cannot open Forum. They are mentioned there while on a canvas of their own.
  const mine=(await inPage<{id:string}>(mate.page,'POST','/api/canvases',{id:crypto.randomUUID(),name:'Mine'})).id;
  await mate.page.goto(`${base}/?view=canvas&canvas=${mine}`);
  await mate.page.locator('.canvas-name').getByText('Mine',{exact:true}).waitFor();
  await call(h,'POST','/api/messages',{id:crypto.randomUUID(),channelId:payments,text:'@mate please check the payments',mentions:[{kind:'HUMAN',name:'mate',start:0,end:5}],attachments:[]});
  const needs=mate.page.getByRole('button',{name:'Needs you (1)',exact:true});
  await needs.waitFor({timeout:15000});
  // Payments belongs on Forum, so it is not one of their loose chats.
  assert.equal(await mate.page.getByRole('button',{name:/^Loose chats/}).innerText().then(t=>/\b1\b/.test(t)),true,'only the harness chat is loose');
  await needs.click();
  await mate.page.getByRole('list',{name:'Needs you'}).getByRole('button').first().click();

  const gate=mate.page.getByRole('region',{name:"You were mentioned on a canvas you can't open yet",exact:true});
  await gate.waitFor();
  await gate.getByText('demo-owner mentioned you in Payments, on Forum. Ask demo-owner for access to open it.',{exact:true}).waitFor();
  assert.equal(await mate.page.locator('.canvas-chat').count(),0,'the chat does not open over another canvas');
  await gate.getByRole('textbox',{name:'Message to demo-owner',exact:true}).fill("I'm on ops this week");
  await gate.getByRole('combobox',{name:'Access to ask for',exact:true}).selectOption({label:'Ask to edit'});
  await shot(mate.page,'canvas-access-gate-desktop');
  const asked=mate.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(`/api/canvases/${forum}/access-requests`));
  await gate.getByRole('button',{name:'Request access',exact:true}).click();
  assert.equal((await asked).status(),201);
  await gate.getByRole('button',{name:'Requested',exact:true}).waitFor();
  await gate.getByText(/^Request sent\. demo-owner sees it under Needs you/).waitFor();
  const {incoming}=await call<{incoming:{humanId:string;role:string;note:string}[]}>(h,'GET','/api/canvases/access-requests');
  assert.deepEqual(incoming.map(r=>[r.role,r.note]),[['edit',"I'm on ops this week"]]);

  // A reload keeps the request page and remembers the request.
  await mate.page.reload();
  await gate.getByRole('button',{name:'Requested',exact:true}).waitFor();
  await mate.page.setViewportSize({width:390,height:844});
  await gate.waitFor();
  assert.equal(await mate.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'no sideways scroll');
  await shot(mate.page,'canvas-access-gate-phone');

  // Back to the canvas closes the chat.
  await mate.page.setViewportSize({width:1440,height:900});
  await gate.getByRole('button',{name:'Back to the canvas',exact:true}).click();
  await mate.page.waitForURL(url=>!url.searchParams.has('chat'));
  await mate.page.locator('.canvas-surface').waitFor();

  // Mate waits on the request page while the owner answers in Needs you (mockup screen 5).
  await mate.page.goto(`${base}/?view=canvas&canvas=${mine}&chat=${payments}&mode=focus`);
  await gate.getByRole('button',{name:'Requested',exact:true}).waitFor();
  await page.goto(`${base}/?view=canvas&canvas=${forum}`);
  await page.locator('.canvas-name').getByText('Forum',{exact:true}).waitFor();
  await page.getByRole('button',{name:/^Needs you \([1-9]/}).click();
  const request=page.getByRole('group',{name:'mate asks to edit Forum',exact:true});
  await request.waitFor();
  await page.getByText('In Payments · “I\'m on ops this week”',{exact:true}).waitFor();
  await shot(page,'canvas-access-needs-owner');
  const decided=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/decide'));
  await request.getByRole('button',{name:'Let them edit',exact:true}).click();
  assert.equal((await decided).status(),200);
  await page.getByText('Done. They can open the canvas now.',{exact:true}).waitFor();
  // The request page notices the yes and opens the chat on Forum.
  await mate.page.waitForURL(url=>url.searchParams.get('canvas')===forum&&url.searchParams.get('chat')===payments,{timeout:15000});
  await mate.page.locator('.canvas-chat').waitFor();

  // The owner mentions someone who cannot open Forum: the offer to share shows above the message box (mockup screen 3).
  const ben=await h.loginAs('ben');
  await page.goto(`${base}/?view=canvas&canvas=${forum}&chat=${payments}&mode=focus`);
  await page.locator('.canvas-chat').waitFor();
  const input=page.locator('.canvas-chat').getByRole('textbox',{name:'Message',exact:true});
  await input.fill('@ben');
  await page.getByRole('listbox',{name:'Mention people and agents'}).getByRole('option').filter({hasText:'Person · Joins when you send'}).filter({hasText:'ben'}).click();
  await page.waitForFunction(()=>document.querySelector<HTMLTextAreaElement>('.canvas-chat textarea[aria-label="Message"]')?.value==='@ben ');
  await input.press('End');await input.pressSequentially('can you take a look?');
  await input.press('Enter');
  const prompt=page.getByRole('region',{name:"ben can't open this canvas",exact:true});
  await prompt.waitFor();
  await prompt.getByText('They get the mention, but the chat opens on Forum. Share it with them?',{exact:true}).waitFor();
  await shot(page,'canvas-access-mention-prompt');
  const shared=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith(`/api/canvases/${forum}/members`));
  await prompt.getByRole('button',{name:'Share · can view',exact:true}).click();
  assert.equal((await shared).status(),200);
  await prompt.waitFor({state:'detached'});
  const bens=await inPage<{id:string;role:string}[]>(ben.page,'GET','/api/canvases');
  assert.deepEqual(bens.filter(c=>c.id===forum).map(c=>c.role),['view'],'ben can view Forum');
},{canvas:true,viewport:{width:1440,height:900}});
