import {tmpdir} from 'node:os';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(join(process.cwd(),'apps/user-ui/package.json'));
const server=spawn(process.execPath,[join(dirname(require.resolve('vite/package.json')),'bin/vite.js'),'--host','127.0.0.1','--port','5312','--strictPort'],{cwd:join(process.cwd(),'apps/user-ui'),stdio:'pipe'});
const screenshots=mkdtempSync(join(tmpdir(),'nest-quick-tour-'));
console.log('Screenshots:', screenshots);
let browser;
try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Vite timeout')),20000);server.stdout.on('data',b=>{if(b.toString().includes('5312')){clearTimeout(timer);resolve();}});server.on('exit',()=>{clearTimeout(timer);reject(Error('Vite exited'));});});
 browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));let user='tour-user',writes=0;
 await page.route('**/api/**',async route=>{const r=route.request(),p=new URL(r.url()).pathname;if(r.method()!=='GET')writes++;let data=[];
 if(p==='/api/auth/me')data={id:user,username:user};
 else if(p==='/api/branding')data={displayName:'Camplight',logoUrl:'/brand/camplight-logo-white.svg',primaryColor:'#350956',accentColor:'#ff7557',backgroundColor:'#f8f4ff'};
 else if(p==='/api/onboarding/summary')data={setup:null};
 else if(p==='/api/collaboration/agents')data={items:[]};
 else if(p==='/api/service-agent')data={name:null};
 else if(p==='/api/projects/dashboard')data={projects:[],tasks:{total:0,finished:0,needsReview:0,changesRequested:0},reviews:[],changes:[]};
 else if(p==='/api/community/skills')data={skills:[],total:0,offset:0,limit:8};
 else if(p==='/api/mentions')data={items:[]};
 await route.fulfill({json:data});});await page.routeWebSocket('**/ws',()=>{});
 const sidebar=page.locator('.sidebar'),card=page.locator('.sidebar-tour'),account=page.locator('.sidebar-account-trigger');
 const startCard=page.getByRole('button',{name:'Start the tour',exact:true});
 // Each step spotlights its sidebar link: the highlight ring surrounds the link's box.
 const spotlights=async target=>{await page.waitForTimeout(400);const box=await page.locator(`[data-tour="${target}"]`).boundingBox();const ring=await page.locator('.quick-tour-shade rect[stroke]').evaluate(el=>['x','y','width','height'].map(a=>Number(el.getAttribute(a))));
  assert(box&&box.width>0,`${target} target visible`);assert(ring[0]<=box.x&&ring[1]<=box.y&&ring[0]+ring[2]>=box.x+box.width&&ring[1]+ring[3]>=box.y+box.height,`ring surrounds ${target}`);};
 const quickTourFromMenu=async()=>{await account.click();await page.getByRole('menu',{name:'Account menu'}).waitFor();await page.getByRole('menuitem',{name:'Quick tour',exact:true}).click();};
 await page.goto('http://127.0.0.1:5312/?view=agents');await startCard.waitFor();
 assert.match(await card.textContent(),/Start here.*3 short steps: start a chat, meet your agents, add a skill\./);
 assert.equal(await page.getByRole('dialog').count(),0);const originalUrl=page.url();
 await startCard.click();const dialog=page.getByRole('dialog',{name:'Start with a conversation'});await dialog.waitFor();assert(await page.locator('.app-shell').evaluate(el=>el.inert));
 assert.match(await dialog.textContent(),/QUICK START · 1 OF 3.*New chat.*Chats/);await spotlights('chats');
 await page.screenshot({path:join(screenshots,'desktop.png'),fullPage:true});
 await page.keyboard.press('Tab');assert(await page.getByRole('button',{name:'Skip tour'}).evaluate(el=>el===document.activeElement));await page.keyboard.press('Shift+Tab');assert(await page.getByRole('button',{name:'Next',exact:true}).evaluate(el=>el===document.activeElement));
 await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByRole('heading',{name:'Meet your agents'}).waitFor();await spotlights('agents');
 await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByRole('heading',{name:'Give your agent new skills'}).waitFor();await spotlights('community');
 await page.getByRole('button',{name:'Back',exact:true}).click();await page.getByRole('button',{name:'Back',exact:true}).click();await dialog.waitFor();
 // Escape ends the tour; the card is gone, so focus lands on the account menu, where Quick tour now lives.
 await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await card.count(),0);assert(await account.evaluate(el=>el===document.activeElement));assert.equal(page.url(),originalUrl);
 await page.reload();await account.waitFor();assert.equal(await card.count(),0);
 await quickTourFromMenu();await dialog.waitFor();await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);assert(await account.evaluate(el=>el===document.activeElement));
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Menu',exact:true}).click();await page.waitForTimeout(400);await quickTourFromMenu();await dialog.waitFor();await page.waitForTimeout(400);
 assert(await sidebar.evaluate(el=>el.classList.contains('sidebar-mobile-open')));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await spotlights('chats');
 await page.screenshot({path:join(screenshots,'mobile.png'),fullPage:true});
 await page.getByRole('button',{name:'Next',exact:true}).click();await spotlights('agents');await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByRole('heading',{name:'Give your agent new skills'}).waitFor();await page.getByRole('button',{name:'Get started',exact:true}).click();
 // The drawer was open when the tour started from it, so it stays open; the page is interactive again.
 assert(await sidebar.evaluate(el=>el.classList.contains('sidebar-mobile-open')));assert(!await page.locator('.app-shell').evaluate(el=>el.inert));
 await page.setViewportSize({width:390,height:600});await quickTourFromMenu();await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByRole('button',{name:'Next',exact:true}).click();await page.waitForTimeout(400);const bounds=await page.locator('[data-tour="community"]').boundingBox(),tourCard=await page.getByRole('dialog').boundingBox();assert(bounds&&tourCard&&bounds.y+bounds.height<tourCard.y);await page.keyboard.press('Escape');
 // A fresh user on a phone finds the tour card inside the drawer; skipping it remembers the tour for them.
 user='second-user';await page.setViewportSize({width:390,height:844});await page.reload();await account.waitFor({state:'attached'});assert(!await sidebar.evaluate(el=>el.classList.contains('sidebar-mobile-open')));
 await page.getByRole('button',{name:'Menu',exact:true}).click();await startCard.click();await page.getByRole('button',{name:'Skip tour'}).click();assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await card.count(),0);assert(await sidebar.evaluate(el=>el.classList.contains('sidebar-mobile-open')));
 await page.setViewportSize({width:1440,height:1000});await page.reload();await account.waitFor();assert.equal(await card.count(),0);assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('PASS: first-visit tour card, three sidebar spotlights (Chats, Agents, Community), back/next/finish/skip/Escape, focus trap/restore, inert background, replay from the account menu, per-user persistence, mobile drawer/overflow, no navigation or writes. Synthetic screenshots.');
}finally{await browser?.close();server.kill('SIGTERM');}
