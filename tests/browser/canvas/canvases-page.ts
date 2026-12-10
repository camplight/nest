// The Canvases page: sections, workspace sharing through the tile menu, search, list layout and Recent.
// Two sessions on the real engine, API and WS. Synthetic data.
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
const sections=(page:Page)=>page.getByRole('navigation',{name:'Sections',exact:true});
const tile=(page:Page,name:string)=>page.getByRole('article',{name,exact:true});
async function shot(page:Page,name:string){
  const dir=process.env.NEST_CHAT_SHOTS_DIR||join(tmpdir(),'nest-chat-ui-shots',basename(process.cwd()));
  mkdirSync(dir,{recursive:true});
  await page.screenshot({path:join(dir,`${name}.png`),fullPage:true});
  console.log(`  screenshot: ${join(dir,`${name}.png`)}`);
}

await runChatTest('canvases page: share with the workspace, find it, list it and open it',async h=>{
  const {page,base}=h;
  const make=async(name:string)=>(await call<{id:string;version:number}>(h,'POST','/api/canvases',{id:crypto.randomUUID(),name}));
  await make('Launch');
  const roadmap=await make('Roadmap');
  const retro=await make('Retro');
  await call(h,'POST',`/api/canvases/${roadmap.id}/areas`,{id:crypto.randomUUID(),title:'Plan',x:0,y:0,w:600,h:400,tint:'moss'});
  await call(h,'POST',`/api/canvases/${roadmap.id}/cards`,{cards:[{channelId:h.project.channelId,x:40,y:80}]});
  await call(h,'PUT',`/api/canvases/${retro.id}/members`,{visibility:'workspace',workspaceRole:'view',members:[],version:retro.version});
  const mate=await h.loginAs('mate');

  // The owner shares Roadmap with everyone from its tile menu.
  await page.goto(`${base}/?view=canvases`);
  await tile(page,'Roadmap').waitFor();
  await tile(page,'Roadmap').hover();
  await page.getByRole('button',{name:'More for Roadmap',exact:true}).click();
  await page.getByRole('menuitem',{name:'Share…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Share canvas',exact:true});
  await dialog.getByRole('radio',{name:'Everyone in the workspace',exact:true}).check();
  await dialog.getByRole('combobox',{name:"Everyone's access",exact:true}).selectOption({label:'Can edit'});
  const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/members'));
  await dialog.getByRole('button',{name:'Save',exact:true}).click();
  assert.equal((await saved).status(),200);
  await dialog.waitFor({state:'detached'});
  await tile(page,'Roadmap').getByText('Workspace',{exact:true}).waitFor();

  // The owner opens Roadmap, so the teammate sees them there.
  await tile(page,'Roadmap').getByRole('button',{name:'Open Roadmap',exact:true}).click();
  await page.waitForURL(url=>url.searchParams.get('view')==='canvas'&&url.searchParams.get('canvas')===roadmap.id);
  await page.locator(`.canvas-card[data-channel-id="${h.project.channelId}"]`).waitFor();

  // The teammate never opened anything: the page lands on Yours, and Workspace lists both open canvases.
  await mate.page.goto(`${base}/?view=canvases`);
  await mate.page.getByRole('heading',{name:'Yours',exact:true}).waitFor();
  await mate.page.getByText('Nothing here yet.',{exact:true}).waitFor();
  await sections(mate.page).getByRole('button',{name:/^Workspace/}).click();
  await tile(mate.page,'Roadmap').waitFor();
  await tile(mate.page,'Retro').waitFor();
  assert.equal(await tile(mate.page,'Launch').count(),0,'a private canvas stays private');
  await tile(mate.page,'Roadmap').getByText('1 here now',{exact:true}).waitFor({timeout:9000});
  assert.equal(await tile(mate.page,'Roadmap').locator('.canvases-thumb-area').count(),1,'the mini-map draws the area');
  await shot(mate.page,'canvases-page-desktop');

  // Search narrows the section; the list layout is remembered.
  await mate.page.getByRole('textbox',{name:'Search canvases',exact:true}).fill('road');
  await tile(mate.page,'Retro').waitFor({state:'detached'});
  await tile(mate.page,'Roadmap').waitFor();
  await mate.page.getByRole('button',{name:'List',exact:true}).click();
  await mate.page.getByRole('list',{name:'Workspace',exact:true}).getByRole('button',{name:'Open Roadmap',exact:true}).waitFor();
  await mate.page.reload();
  await sections(mate.page).getByRole('button',{name:/^Workspace/}).click();
  const row=mate.page.getByRole('list',{name:'Workspace',exact:true}).getByRole('button',{name:'Open Roadmap',exact:true});
  await row.waitFor();
  await row.click();
  await mate.page.waitForURL(url=>url.searchParams.get('view')==='canvas'&&url.searchParams.get('canvas')===roadmap.id);
  await mate.page.locator(`.canvas-card[data-channel-id="${h.project.channelId}"]`).waitFor();

  // Back on the page, Roadmap is under Recent, the landing section now.
  await mate.page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Canvas',exact:true}).click();
  await mate.page.waitForURL(url=>url.searchParams.get('view')==='canvases');
  await mate.page.getByRole('heading',{name:'Recent',exact:true}).waitFor();
  await mate.page.getByRole('list',{name:'Recent',exact:true}).getByRole('button',{name:'Open Roadmap',exact:true}).waitFor();
  await mate.page.getByRole('button',{name:'Tiles',exact:true}).click();
  await tile(mate.page,'Roadmap').getByText(/opened just now/).waitFor();

  // Phone: sections become a chip row and tiles take the full width.
  await mate.page.setViewportSize({width:390,height:844});
  await sections(mate.page).getByRole('button',{name:/^Workspace/}).click();
  await tile(mate.page,'Retro').waitFor();
  const box=(await tile(mate.page,'Retro').boundingBox())!;
  assert.ok(box.width>320,`a tile is full width on a phone (${box.width})`);
  assert.equal(await mate.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'no sideways scroll');
  await shot(mate.page,'canvases-page-phone');
},{canvas:true,viewport:{width:1440,height:900}});
