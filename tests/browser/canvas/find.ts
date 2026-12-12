// Needs you and Ctrl K search on a canvas (Task 11; search everywhere since the sidebar redesign) on the real engine, API and WS. Synthetic data.
import assert from 'node:assert/strict';
import type {Page} from 'playwright';
import {runChatTest,type ChatHarness} from '../support/chat-harness';

async function call<T>(h:ChatHarness,method:string,path:string,body?:unknown):Promise<T>{
  const response=await fetch(h.apiUrl+path,{method,headers:{cookie:h.cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response.ok)throw Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.status===204?undefined as T:await response.json() as T;
}
const needsButton=(page:Page,count:number)=>page.getByRole('button',{name:`Needs you (${count})`,exact:true});
const searchDialog=(page:Page)=>page.getByRole('dialog',{name:'Search',exact:true});

await runChatTest('canvas find: Needs you from a real mention, jump to the chat, This canvas search and the composer shortcut',async h=>{
  const {page,base}=h;
  // The harness project chat is placed; an invoice project chat stays loose.
  const loose=await call<{channelId:string}>(h,'POST','/api/projects',{id:crypto.randomUUID(),name:'Synthetic invoice chat',description:'Synthetic test project',members:[]});
  // Twenty more loose chats, so one search overflows the results box.
  for(let i=0;i<20;i++)await call(h,'POST','/api/projects',{id:crypto.randomUUID(),name:`Scroll probe ${i}`,description:'Synthetic test project',members:[]});
  const {id}=await call<{id:string}>(h,'POST','/api/canvases',{id:crypto.randomUUID(),name:'Find launch'});
  await call(h,'POST',`/api/canvases/${id}/cards`,{cards:[{channelId:h.project.channelId,x:200,y:200}]});
  await page.goto(`${base}/?view=canvas&canvas=${id}`);
  await page.locator('.canvas-surface .canvas-world').waitFor({state:'attached'});
  await needsButton(page,0).waitFor();

  // A second human mentions the owner in the placed chat, through the normal send path.
  const bob=await h.loginAs('demo-bob');
  const sent=await bob.page.evaluate(async channelId=>{
    const response=await fetch('/api/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
      id:crypto.randomUUID(),channelId,text:'@demo-owner please review the plan',mentions:[{kind:'HUMAN',name:'demo-owner',start:0,end:11}],attachments:[]})});
    return response.status;
  },h.project.channelId);
  assert.equal(sent,201);
  await needsButton(page,1).waitFor();

  // The item names the chat and the sender; clicking it centres the card and opens the chat in focus.
  await needsButton(page,1).click();
  const item=page.getByRole('list',{name:'Needs you'}).getByRole('button').first();
  assert.match(await item.innerText(),/Synthetic chat project/);
  assert.match(await item.innerText(),/demo-bob/);
  await item.click();
  const chat=page.locator('.canvas-chat');
  // The card was centred at a readable zoom (at least 0.8 of its 280 px width) while the chat opened.
  await page.waitForFunction(id=>{const card=document.querySelector(`.canvas-card[data-channel-id="${id}"]`);return !!card&&card.getBoundingClientRect().width>=224-1;},h.project.channelId);
  await chat.waitFor();
  assert.equal(await chat.getAttribute('data-mode'),'focus');
  assert.equal(new URL(page.url()).searchParams.get('chat'),h.project.channelId);
  await chat.getByRole('button',{name:'Close',exact:true}).click();
  await chat.waitFor({state:'detached'});

  // Ctrl+K opens search everywhere on its This canvas tab; "invoice" lists the loose chat, and Enter opens it.
  await page.locator('.canvas-surface').click({position:{x:5,y:5}});
  await page.keyboard.press('Control+k');
  const dialog=searchDialog(page);
  await dialog.waitFor();
  assert.equal(await dialog.getByRole('tab',{name:'This canvas',exact:true}).getAttribute('aria-selected'),'true','a canvas opens search on This canvas');
  const tabs=await dialog.getByRole('tab').allInnerTexts();
  assert.deepEqual(tabs,['This canvas','All','Chats','Agents','Canvases','Community']);
  await page.keyboard.type('invoice');
  const here=dialog.getByRole('group',{name:'This canvas',exact:true});
  await here.getByRole('option',{name:/Synthetic invoice chat/}).waitFor();
  assert.equal(await here.getByRole('option',{name:/Synthetic chat project/}).count(),0,'the placed card does not match');
  assert.equal(await dialog.getByRole('group',{name:'Everywhere else',exact:true}).count(),0,'This canvas lists only this canvas');
  await page.keyboard.press('Enter');
  await chat.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('chat'),loose.channelId);
  await dialog.waitFor({state:'detached'});
  assert.match(await chat.locator('.canvas-chat-title').innerText(),/Synthetic invoice chat/);
  // The Loose chats drawer opens beside it and points at the chat.
  await page.getByRole('complementary',{name:'Loose chats',exact:true}).locator(`.canvas-drawer-row[data-highlight][data-channel-id="${loose.channelId}"]`).waitFor();

  // Ctrl+K from the composer opens search too (no composer binds it); Escape closes only search and focus goes back.
  const composer=chat.getByRole('textbox',{name:'Message',exact:true});
  await composer.click();
  await page.keyboard.press('Control+k');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  await chat.waitFor();
  assert.ok(await composer.evaluate(el=>el===document.activeElement||el.contains(document.activeElement)),'focus returns to the composer');
  await chat.getByRole('button',{name:'Close',exact:true}).click();
  await chat.waitFor({state:'detached'});

  // A card on this canvas is found by name and opens; the toolbar's Search button opens the same search.
  await page.locator('.canvas-tools').getByRole('button',{name:'Search',exact:true}).click();
  await dialog.waitFor();
  await page.keyboard.type('synthetic chat');
  await here.getByRole('option').first().waitFor();
  await page.keyboard.press('Enter');
  await chat.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('chat'),h.project.channelId);
  await chat.getByRole('button',{name:'Close',exact:true}).click();
  await chat.waitFor({state:'detached'});

  // Many results overflow the list; the active option stays inside its visible box while arrowing down.
  await page.locator('.canvas-surface').click({position:{x:5,y:5}});
  await page.keyboard.press('Control+k');
  await dialog.waitFor();
  await page.keyboard.type('scroll probe');
  await page.waitForFunction(()=>document.querySelectorAll('.search-palette [role="group"][aria-label="This canvas"] [role="option"]').length>=20);
  const box=dialog.locator('.search-results');
  assert.ok(await box.evaluate(el=>el.scrollHeight>el.clientHeight),'the results overflow their box');
  for(let i=0;i<19;i++){
    await page.keyboard.press('ArrowDown');
    const inside=await page.evaluate(()=>{
      const active=document.querySelector('.search-palette [role="option"][aria-selected="true"]')!.getBoundingClientRect();
      const list=document.querySelector('.search-results')!.getBoundingClientRect();
      return active.top>=list.top-1&&active.bottom<=list.bottom+1;
    });
    assert.ok(inside,`active option ${i+2} is visible`);
  }
  assert.equal(await here.getByRole('option').count(),20);
  // → at the end of the query moves to All: this canvas first, then the projects under Everywhere else.
  await page.keyboard.press('ArrowRight');
  assert.equal(await dialog.getByRole('tab',{name:'All',exact:true}).getAttribute('aria-selected'),'true');
  const elsewhere=dialog.getByRole('group',{name:'Everywhere else',exact:true});
  await elsewhere.getByRole('option',{name:/Scroll probe/}).first().waitFor();
  const groups=await dialog.getByRole('group').evaluateAll(list=>list.map(el=>el.getAttribute('aria-label')));
  assert.deepEqual(groups,['This canvas','Everywhere else','Actions']);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});

  // Escape closes the search without acting.
  await page.locator('.canvas-surface').click({position:{x:5,y:5}});
  await page.keyboard.press('Control+k');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.equal(await chat.count(),0);
},{canvas:true});
