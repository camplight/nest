// Ctrl K search everywhere (sidebar redesign spec §3) on the real engine, API and UI. Synthetic data.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import type {Page} from 'playwright';
import {agentName,runChatTest,type ChatHarness} from './support/chat-harness';

async function call<T>(h:ChatHarness,method:string,path:string,body?:unknown):Promise<T>{
  const response=await fetch(h.apiUrl+path,{method,headers:{cookie:h.cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response.ok)throw Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.status===204?undefined as T:await response.json() as T;
}
const palette=(page:Page)=>page.getByRole('dialog',{name:'Search',exact:true});
const field=(page:Page)=>palette(page).getByRole('combobox',{name:'Search',exact:true});
const activeOption=(page:Page)=>palette(page).locator('[role="option"][aria-selected="true"]');
async function openWithKeys(page:Page){await page.keyboard.press('Control+k');await palette(page).waitFor();await page.waitForFunction(()=>document.activeElement?.getAttribute('role')==='combobox');}
async function closeWithEscape(page:Page){await page.keyboard.press('Escape');await palette(page).waitFor({state:'detached'});}

await runChatTest('search: Ctrl K everywhere, keyboard results, agent actions, a drafted new chat, no stacking and the phone sheet',async h=>{
  const {page,base}=h;
  // The owner's personal agent is the harness agent, so New chat about carries the query as a draft.
  const me=await call<{id:string}>(h,'GET','/api/auth/me');
  const agent=await call<{id:string}>(h,'GET',`/api/agents/${agentName}`);
  h.productDb.prepare('INSERT INTO product_personal_agents(owner_id,id,name,character,brief,model_id,runner_id,workspace_path,agent_id,completed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(me.id,crypto.randomUUID(),agentName,'pip','','wrapped:none','fixture-runner',join('/tmp','unused'),agent.id,Date.now(),Date.now());
  const alpha=await call<{id:string}>(h,'POST','/api/projects',{id:crypto.randomUUID(),name:'Synthetic zebra alpha',description:'Synthetic search project',members:[]});
  const beta=await call<{id:string}>(h,'POST','/api/projects',{id:crypto.randomUUID(),name:'Synthetic zebra beta',description:'Synthetic search project',members:[]});

  // Ctrl K from the dashboard opens the palette on All: Recent, then the Actions.
  await page.goto(`${base}/?view=dashboard`);
  await page.getByRole('navigation',{name:'Main navigation'}).waitFor();
  const opener=page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:/^Search/});
  await opener.click();
  await palette(page).waitFor();
  assert.equal(await field(page).getAttribute('placeholder'),'Search chats, agents, canvases…');
  await closeWithEscape(page);
  assert.ok(await opener.evaluate(el=>el===document.activeElement),'focus returns to the sidebar Search');
  await openWithKeys(page);
  assert.equal(await palette(page).getByRole('tab',{name:'All',exact:true}).getAttribute('aria-selected'),'true');
  await palette(page).getByRole('group',{name:'Recent',exact:true}).getByRole('option',{name:/Synthetic zebra beta/}).waitFor();
  const actions=palette(page).getByRole('group',{name:'Actions',exact:true}).getByRole('option');
  assert.deepEqual(await actions.locator('.search-label').allInnerTexts(),[`New chat with ${agentName}`,'New project','Workspace settings']);
  await h.screenshot('search-open-desktop');
  // A short window caps the dialog: the results scroll, and the tab row keeps its full height (labels are not clipped).
  const size=page.viewportSize()!;
  await page.setViewportSize({width:size.width,height:380});
  const tabs=palette(page).locator('.search-tabs');
  assert.ok(await palette(page).locator('.search-results').evaluate(el=>el.scrollHeight>el.clientHeight),'the results overflow in a short window');
  assert.ok(await tabs.evaluate(el=>el.scrollHeight<=el.clientHeight),'the tab row is not squeezed by the results');
  await page.setViewportSize(size);
  // Tab stays in the dialog: the field, Close and the selected tab are its stops (the other tabs are not).
  const inside=()=>page.evaluate(()=>Boolean(document.activeElement?.closest('.search-palette')));
  const stops:string[]=[];
  for(let i=0;i<4;i++){await page.keyboard.press('Tab');assert.ok(await inside(),'Tab stays in search');stops.push(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')||document.activeElement?.textContent||''));}
  assert.deepEqual(stops,['Close search','All','Search','Close search']);
  // From Close: Shift+Tab to the field, then wraps to the last stop.
  await page.keyboard.press('Shift+Tab');await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'All','Shift+Tab wraps from the field to the selected tab');
  // The focus ring sits inside the tab: the scrolling tab row would clip a ring drawn outside it.
  assert.ok(await page.evaluate(()=>{const el=document.activeElement as HTMLElement;const style=getComputedStyle(el);const reach=parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset);const tab=el.getBoundingClientRect();const row=el.closest('.search-tabs')!.getBoundingClientRect();return style.outlineStyle!=='none'&&tab.top-reach>=row.top&&tab.left-reach>=row.left;}),'the focused tab keeps its whole focus ring');
  await field(page).focus();

  // Typing a chat name: the first result is active; ↓ and ↵ open the next one.
  await page.keyboard.type('zebra');
  const chats=palette(page).getByRole('group',{name:'Chats',exact:true});
  await chats.getByRole('option',{name:/Synthetic zebra alpha/}).waitFor();
  assert.deepEqual(await chats.getByRole('option').evaluateAll(list=>list.map(el=>el.querySelector('mark')?.textContent)),['zebra','zebra'],'the match is highlighted');
  assert.match(await activeOption(page).innerText(),/Synthetic zebra beta/,'the newest match is first and active');
  await page.keyboard.press('ArrowDown');
  assert.match(await activeOption(page).innerText(),/Synthetic zebra alpha/);
  assert.equal(await palette(page).locator('[role="group"]').last().getAttribute('aria-label'),'Actions','Actions come last');
  await h.screenshot('search-typing-desktop');
  // Ctrl ↵ opens the active result in a new tab and leaves this page where it was.
  const [popup]=await Promise.all([page.context().waitForEvent('page'),page.keyboard.press('Control+Enter')]);
  await popup.waitForURL(url=>url.searchParams.get('project')===alpha.id);
  await popup.close();
  await palette(page).waitFor({state:'detached'});
  assert.equal(new URL(page.url()).searchParams.get('view'),'dashboard');
  await openWithKeys(page);
  await page.keyboard.type('zebra');
  await chats.getByRole('option',{name:/Synthetic zebra alpha/}).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await palette(page).waitFor({state:'detached'});
  await page.waitForURL(url=>url.searchParams.get('project')===alpha.id);
  await page.getByRole('heading',{name:'Synthetic zebra alpha',level:1,exact:true}).waitFor();

  // Ctrl K inside the composer opens search too; Escape gives the composer its focus back.
  const composer=page.getByRole('textbox',{name:'Message',exact:true});
  await composer.click();
  await openWithKeys(page);
  await closeWithEscape(page);
  assert.ok(await composer.evaluate(el=>el===document.activeElement||el.contains(document.activeElement)),'focus returns to the composer');

  // Another modal dialog is open: Ctrl K does not stack a second one (the New chat picker, then Workspace settings).
  const nav=page.getByRole('navigation',{name:'Main navigation'});
  await nav.getByRole('button',{name:'More ways to start',exact:true}).click();
  await page.getByRole('menuitem',{name:/^New chat with…/}).click();
  const picker=page.getByRole('dialog',{name:'New chat with',exact:true});
  await picker.waitFor();
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(200);
  assert.equal(await palette(page).count(),0,'no search over the New chat picker');
  await page.keyboard.press('Escape');await picker.waitFor({state:'hidden'});
  await openWithKeys(page);
  await palette(page).getByRole('option',{name:/Workspace settings/}).click();
  const settings=page.getByRole('dialog',{name:'Workspace settings',exact:true});
  await settings.waitFor();
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(200);
  assert.equal(await palette(page).count(),0,'no search over Workspace settings');
  await settings.getByRole('button',{name:'Close workspace settings',exact:true}).click();
  await settings.waitFor({state:'hidden'});

  // Agents tab (→ twice from an empty query): Alt ↵ lists what to do with the highlighted agent.
  await openWithKeys(page);
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');
  assert.equal(await palette(page).getByRole('tab',{name:'Agents',exact:true}).getAttribute('aria-selected'),'true');
  assert.match(await activeOption(page).innerText(),new RegExp(agentName));
  await page.keyboard.press('Alt+Enter');
  const agentActions=palette(page).getByRole('group',{name:`Actions on ${agentName}`,exact:true}).getByRole('option');
  await agentActions.first().waitFor();
  const labels=await agentActions.locator('.search-label').allInnerTexts();
  assert.deepEqual(labels.slice(0,2),[`New chat with ${agentName}`,`Open ${agentName} settings`]);
  assert.match(await activeOption(page).innerText(),new RegExp(`New chat with ${agentName}`),'the first action is active');
  await h.screenshot('search-agent-actions-desktop');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForURL(url=>url.searchParams.get('view')==='agents'&&url.searchParams.get('agent')===agentName&&url.searchParams.get('tab')==='settings');

  // No results: say so, link to Archived chats, and offer New chat about.
  await openWithKeys(page);
  await page.keyboard.type('Synthetic draft idea');
  await palette(page).getByRole('status').getByText('Nothing matches "Synthetic draft idea"',{exact:true}).waitFor();
  await palette(page).getByText('Try fewer words, or look in Archived chats.',{exact:true}).waitFor();
  assert.match(await activeOption(page).innerText(),/New chat about "Synthetic draft idea"/);
  await h.screenshot('search-none-desktop');
  await palette(page).getByRole('button',{name:'Archived chats',exact:true}).click();
  await page.getByRole('heading',{name:'Chats',level:1,exact:true}).waitFor();
  assert.equal(await page.getByRole('group',{name:'Show',exact:true}).getByRole('button',{name:/^Archived/}).getAttribute('aria-pressed'),'true');

  // New chat about "x": a new chat with the personal agent and x in its composer, not sent.
  const before=await call<{id:string}[]>(h,'GET','/api/channels');
  await openWithKeys(page);
  await page.keyboard.type('Synthetic draft idea');
  await palette(page).getByRole('status').waitFor();
  await page.keyboard.press('Enter');
  await palette(page).waitFor({state:'detached'});
  await page.waitForURL(url=>Boolean(url.searchParams.get('channel'))&&!before.some(channel=>channel.id===url.searchParams.get('channel')));
  const channelId=new URL(page.url()).searchParams.get('channel')!;
  const draft=page.getByRole('textbox',{name:'Message',exact:true});
  for(let i=0;i<100&&(await draft.inputValue().catch(()=>''))!=='Synthetic draft idea';i++)await page.waitForTimeout(50);
  assert.equal(await draft.inputValue(),'Synthetic draft idea','the query waits in the composer');
  const sent=await call<unknown[]>(h,'GET',`/api/events?channelId=${encodeURIComponent(channelId)}&type=message.created`);
  assert.equal(sent.length,0,'the draft is not sent');

  // Phones: a full-screen sheet.
  await page.setViewportSize({width:390,height:844});
  await openWithKeys(page);
  const box=(await palette(page).boundingBox())!;
  assert.ok(box.x<=1&&box.y<=1&&box.width>=389&&box.height>=843,`a full-screen sheet: ${JSON.stringify(box)}`);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no sideways scroll');
  await h.screenshot('search-phone');
  await closeWithEscape(page);
});
