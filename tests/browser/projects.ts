import { chromium, type Route } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { createEngine } from './engine';
import { createOrgOpsClient } from '../../packages/orgops-client/src/index';
import { createApp } from '../../apps/api/src/app';
import type {ConnectionProvider} from '../../apps/api/src/integrations/provider';
// The project list opens from the sidebar's Projects entry (the topbar shows the open project's name instead);
// on narrow screens the sidebar is behind the Menu button.
async function browseProjects(page:import('playwright').Page){
  const browse=page.locator('.project-navigation-browse');
  if(!await browse.isVisible())await page.getByRole('button',{name:'Menu',exact:true}).click();
  await browse.click();
}

const dir=mkdtempSync(join(tmpdir(),'nest-project-browser-'));
const screenshots=mkdtempSync(join(tmpdir(),'nest-project-screenshots-'));
const previousRoot=process.env.ORGOPS_PROJECT_ROOT;process.env.ORGOPS_PROJECT_ROOT=dir;
const engine=createEngine({dbPath:join(dir,'engine.sqlite'),dataDir:dir,adminUser:'owner',adminPass:'test-password',runnerToken:'test-runner'});
if(previousRoot===undefined)delete process.env.ORGOPS_PROJECT_ROOT;else process.env.ORGOPS_PROJECT_ROOT=previousRoot;
const orgops=createOrgOpsClient('http://engine',(async(url,init)=>engine.app.fetch(new Request(url,init))) as typeof fetch);
let startNaming!:()=>void,releaseNaming!:()=>void;
const namingStarted=new Promise<void>(resolve=>{startNaming=resolve;});
const namingGate=new Promise<void>(resolve=>{releaseNaming=resolve;});
const aiBrief='AI brief: deliver an accessible website launch, ready for owner review. Confirm the launch date. '+ 'Preserve the supplied business context and accessibility requirements. '.repeat(12).trim();
let linkOwner='',linked=false;
const connections:ConnectionProvider={id:'synthetic',subject:owner=>owner,
  apps:async search=>({items:search==='trello'?[{slug:'trello',name:'Trello',description:'Synthetic catalog fixture',connectable:true}]:[],nextCursor:null}),
  accounts:async owner=>({items:linked?[{id:'fixture-account',subject:owner,toolkit:'trello',status:'ACTIVE',disabled:false,shared:false}]:[],nextCursor:null}),
  link:async owner=>{linkOwner=owner;return {redirectUrl:'https://connect.example.test/authorize'};},
  account:async()=>{throw Error('Unexpected account call');},revoke:async()=>{},tools:async()=>({items:[],nextCursor:null}),tool:async()=>{throw Error('Unexpected tool call');},execute:async()=>{throw Error('No tool execution in this test');},
};
const previousNamingToken=process.env.NEST_RUNNER_TOKEN;process.env.NEST_RUNNER_TOKEN='test-runner';
const product=createApp({orgops,connections,dbPath:join(dir,'product.sqlite'),projectNamingModelId:'naming-model',projectNamer:async({text})=>{if(text.startsWith('Website launch')){startNaming();await namingGate;return {name:'Website launch',description:aiBrief};}return {name:text.split('\n')[0].slice(0,120),description:text.slice(0,4000)};}});
if(previousNamingToken===undefined)delete process.env.NEST_RUNNER_TOKEN;else process.env.NEST_RUNNER_TOKEN=previousNamingToken;
const uiRequire=createRequire(join(process.cwd(),'apps/user-ui/package.json'));
const viteCli=join(dirname(uiRequire.resolve('vite/package.json')),'bin/vite.js');
const server=spawn(process.execPath,[viteCli,'--host','127.0.0.1','--port','5298','--strictPort'],{cwd:join(process.cwd(),'apps/user-ui'),stdio:'pipe'});
server.stderr.on('data',chunk=>process.stderr.write(chunk));
try {
  await new Promise<void>((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error('UI readiness timeout')),20000);
    server.on('error',e=>{clearTimeout(timeout);reject(e);});
    server.on('exit',code=>{clearTimeout(timeout);reject(new Error(`UI exited: ${code}`));});
    server.stdout.on('data',chunk=>{if(chunk.toString().includes('5298')){clearTimeout(timeout);resolve();}});
  });
  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:1100}});page.setDefaultTimeout(15000);
    const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
    const login=await product.app.request('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'owner',password:'test-password'})});
    assert.equal(login.status,200);
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
    const headers={cookie,'content-type':'application/json'};
    const fixtureOwner=(await (await product.app.request('/api/auth/me',{headers})).json()).id;
    let channelId:string;
    assert.equal((await product.app.request('/api/models',{method:'POST',headers,body:JSON.stringify({id:'naming-model',provider:'openrouter',modelName:'fixture',enabled:true})})).status,201);
    const created=await product.app.request('/api/agents',{method:'POST',headers,body:JSON.stringify({name:'Builder',visibility:'PRIVATE',modelId:'test-model',workspacePath:join(dir,'workspace')})});assert.equal(created.status,201);
    assert.equal((await product.app.request('/api/agents',{method:'POST',headers,body:JSON.stringify({name:'Moss',description:'Research and make sense of the details.',visibility:'PUBLIC',modelId:'test-model',workspacePath:join(dir,'moss')})})).status,201);
    assert.equal((await product.app.request('/api/humans/invite',{method:'POST',headers,body:JSON.stringify({username:'sarah@example.com',tempPassword:'test-password'})})).status,201);
    const direct=await product.app.request('/api/channels/direct/human-agent',{method:'POST',headers,body:JSON.stringify({agentName:'Builder'})});assert([200,201].includes(direct.status));
    await page.context().addCookies([{name:'nest_session',value:cookie.slice('nest_session='.length),url:'http://127.0.0.1:5298',httpOnly:true}]);
    // Relay browser requests into the real product + engine HTTP handlers. No
    // mocked product state, mutations, permissions or event validation.
    let loseCreationResponse=true;
    let loseFirstMessageResponse=true;
    let failMemberRoster=true;
    const relay=async (route:Route)=>{
      const request=route.request();const url=new URL(request.url());
      const response=await product.app.request(url.pathname+url.search,{method:request.method(),headers:request.headers(),...(request.postDataBuffer()?{body:new Uint8Array(request.postDataBuffer()!)}:{})});
      if(failMemberRoster&&url.pathname==='/api/projects/members'){
        await route.fulfill({status:502,json:{error:'Synthetic team lookup outage'}});return;
      }
      if (loseCreationResponse && url.pathname==='/api/projects' && request.method()==='POST') {
        loseCreationResponse=false;
        await route.fulfill({status:502,json:{error:'Response lost after project creation'}});
        return;
      }
      if(loseFirstMessageResponse&&url.pathname==='/api/messages'&&request.method()==='POST'){loseFirstMessageResponse=false;await route.fulfill({status:502,json:{error:'Response lost after first message'}});return;}
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
    };
    await page.route('**/api/**',relay);
    await page.routeWebSocket('**/ws',socket=>socket.close());
    const emit=async(text:string)=>{
      const r=await product.app.request('/api/events',{method:'POST',headers:{'content-type':'application/json','x-nest-runner-token':'test-runner'},body:JSON.stringify({type:'message.created',source:'agent:Builder',channelId,payload:{text}})});assert.equal(r.status,201);
    };
    await page.goto('http://127.0.0.1:5298/');await page.evaluate(owner=>localStorage.setItem('fixture-owner',owner),fixtureOwner);await page.getByRole('heading',{name:'Dashboard',exact:true}).waitFor();
    const nav=page.getByRole('navigation',{name:'Main navigation'});
    assert.equal(await nav.getByRole('button',{name:'Chats',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'New chat',exact:true}).count(),0);
    await page.getByRole('heading',{name:'Your first project starts here'}).waitFor();
    await page.screenshot({path:join(screenshots,'onboarding-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:join(screenshots,'onboarding-mobile.png'),fullPage:true});
    await page.getByRole('button',{name:'Create a project →',exact:true}).click();
    await page.setViewportSize({width:1440,height:1100});
    assert.equal(new URL(page.url()).searchParams.get('view'),'projects');
    await page.getByRole('heading',{name:'New project',exact:true}).waitFor();
    assert.equal(await page.getByRole('textbox',{name:'Project name',exact:true}).count(),0);
    assert(await page.getByRole('button',{name:'Send',exact:true}).isDisabled());
    assert.equal((product.store.db.prepare('SELECT COUNT(*) AS count FROM product_projects').get() as {count:number}).count,0,'Opening a draft creates nothing');
    const rosterError=page.getByRole('alert').filter({hasText:'We couldn’t load your team'});
    await rosterError.waitFor();failMemberRoster=false;await rosterError.getByRole('button',{name:'Try again',exact:true}).click();
    await rosterError.waitFor({state:'hidden'});
    await page.screenshot({path:join(screenshots,'project-start-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    const firstSend=await page.getByRole('button',{name:'Send',exact:true}).boundingBox();assert(firstSend&&firstSend.y>=0&&firstSend.y+firstSend.height<=844);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:join(screenshots,'project-start-mobile.png'),fullPage:true});
    await page.setViewportSize({width:1440,height:1100});
    const firstMessage=page.getByRole('textbox',{name:'Message',exact:true});
    await firstMessage.fill('Website launch\nShip an accessible landing page.\n@SrH');
    await page.getByRole('option').filter({hasText:'sarah@example.com'}).waitFor();
    await firstMessage.press('Enter');
    assert.equal(new URL(page.url()).searchParams.get('project'),null);
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await firstMessage.press('End');await firstMessage.pressSequentially('@Ms');
    await page.getByRole('option').filter({hasText:'Moss'}).waitFor();
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('.mention-popup')!).opacity==='1');
    await page.waitForFunction(()=>Array.from(document.querySelectorAll<HTMLImageElement>('.mention-popup img')).every(image=>image.complete&&image.naturalWidth>0));
    await page.screenshot({path:join(screenshots,'project-start-mention-desktop.png'),fullPage:true});
    await firstMessage.press('Enter');
    await page.getByText('Joining: sarah@example.com, Moss',{exact:true}).waitFor();
    const originalMessage=await firstMessage.inputValue();
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Response lost after project creation'}).waitFor();
    await page.reload();await page.getByRole('heading',{name:'New project',exact:true}).waitFor();
    assert.equal(await firstMessage.inputValue(),originalMessage);
    assert(await firstMessage.isDisabled());
    await page.getByRole('button',{name:'Retry send',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Response lost after first message'}).waitFor();
    await page.reload();await page.getByRole('button',{name:'Retry send',exact:true}).click();
    assert.equal((product.store.db.prepare('SELECT COUNT(*) AS count FROM product_projects').get() as {count:number}).count,1);
    await page.getByRole('heading',{name:'Website launch',exact:true,level:1}).waitFor();
    assert(new URL(page.url()).searchParams.get('project'));
    console.log('Project created; testing AI brief');
    const projectId=new URL(page.url()).searchParams.get('project')!;
    const namingRun=(async()=>{for(let n=0;n<20;n++)await product.projectNaming.tick();})();
    await namingStarted;assert.notEqual(product.store.projects.project(projectId)?.description,aiBrief,'Chat opens before AI naming completes');releaseNaming();await namingRun;
    await page.locator('.project-about').getByText(aiBrief,{exact:true}).waitFor();
    channelId=product.store.projects.project(projectId)!.channelId;
    const projectChannel=(await (await product.app.request('/api/channels',{headers})).json()).find((channel:any)=>channel.id===channelId);
    assert(projectChannel.participants.some((member:any)=>member.subscriberType==='HUMAN'&&member.subscriberId==='sarah@example.com'));
    assert(projectChannel.participants.some((member:any)=>member.subscriberType==='AGENT'&&member.subscriberId==='Moss'));
    // An agent the person can open links straight to its settings.
    const mossLink=page.locator('.project-assignee').getByRole('link',{name:'Moss',exact:true});
    await mossLink.waitFor();
    assert.equal(new URL(await mossLink.getAttribute('href')!,page.url()).searchParams.get('agent'),'Moss');
    await mossLink.click();
    await page.waitForURL(url=>url.searchParams.get('view')==='agents'&&url.searchParams.get('agent')==='Moss'&&url.searchParams.get('tab')==='settings');
    await page.goBack();await page.locator('.project-about').getByText(aiBrief,{exact:true}).waitFor();
    // The avatar opens the same page; it is one link for keyboards and screen readers, so it is not a second tab stop.
    await page.locator('.project-assignee',{hasText:'Moss'}).locator('.project-assignee-avatar-link').click();
    await page.waitForURL(url=>url.searchParams.get('view')==='agents'&&url.searchParams.get('agent')==='Moss'&&url.searchParams.get('tab')==='settings');
    await page.goBack();await page.locator('.project-about').getByText(aiBrief,{exact:true}).waitFor();
    assert.equal(await page.locator('.project-assignee',{hasText:'Moss'}).getByRole('link').count(),1,'The avatar adds no second link');
    assert.equal(await page.locator('.project-assignee').getByRole('link',{name:'owner',exact:true}).count(),0,'People are not links');
    // The owner removes an agent after confirming; the owner's own row has no remove control.
    assert.equal(await page.getByRole('button',{name:'Remove owner from this project',exact:true}).count(),0,'The owner cannot remove themselves');
    await page.getByRole('button',{name:'Remove Moss from this project',exact:true}).click();
    const confirmRemove=page.getByRole('group',{name:'Remove Moss?',exact:true});
    await confirmRemove.getByText('Moss loses access to this chat and its files.',{exact:true}).waitFor();
    await confirmRemove.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.locator('.project-assignee',{hasText:'Moss'}).getByRole('link',{name:'Moss',exact:true}).waitFor();
    await page.getByRole('button',{name:'Remove Moss from this project',exact:true}).click();
    await page.screenshot({path:join(screenshots,'project-member-remove-desktop.png'),fullPage:true});
    await confirmRemove.getByRole('button',{name:'Remove',exact:true}).click();
    await page.locator('.project-assignee',{hasText:'Moss'}).waitFor({state:'detached'});
    const afterRemoval=(await (await product.app.request('/api/channels',{headers})).json()).find((channel:any)=>channel.id===channelId);
    assert(!afterRemoval.participants.some((member:any)=>member.subscriberType==='AGENT'&&member.subscriberId==='Moss'),'Moss left the project chat');
    console.log('AI brief visible; testing teammate access');
    // A teammate uses their own engine session to discover and open the project.
    engine.db.prepare('UPDATE humans SET must_change_password=0 WHERE username=?').run('sarah@example.com');
    const teammateLogin=await product.app.request('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'sarah@example.com',password:'test-password'})});
    assert.equal(teammateLogin.status,200);
    const teammateContext=await browser.newContext({viewport:{width:1440,height:1100}});
    try{
      await teammateContext.addCookies([{name:'nest_session',value:teammateLogin.headers.get('set-cookie')!.split(';')[0].slice('nest_session='.length),url:'http://127.0.0.1:5298',httpOnly:true}]);
      const teammatePage=await teammateContext.newPage();teammatePage.setDefaultTimeout(15000);
      teammatePage.on('pageerror',error=>errors.push(error.message));
      await teammatePage.route('**/api/**',relay);await teammatePage.routeWebSocket('**/ws',socket=>socket.close());
      await teammatePage.goto('http://127.0.0.1:5298/?view=projects');
      await teammatePage.locator('.project-grid').getByText('Website launch',{exact:true}).click();
      await teammatePage.getByRole('heading',{name:'Website launch',exact:true,level:1}).waitFor();
      await teammatePage.getByRole('textbox',{name:'Message',exact:true}).waitFor();
      assert.equal(await teammatePage.getByRole('navigation',{name:'Project sections'}).getByRole('button',{name:'Members',exact:true}).count(),0);
      await teammatePage.locator('.project-about').getByText('sarah@example.com',{exact:true}).waitFor();
      assert.equal(await teammatePage.locator('.project-about').getByRole('button',{name:/^Remove /}).count(),0,'Only the owner removes members');
      assert.equal(await teammatePage.getByRole('button',{name:'Chat settings',exact:true}).count(),0);
      assert.equal(await teammatePage.getByRole('button',{name:'Edit project details',exact:true}).count(),0);
      console.log('Testing legacy project URL');
      await teammatePage.goto(`http://127.0.0.1:5298/onboarding?view=projects&project=${projectId}&tab=files`);
      await teammatePage.getByRole('heading',{name:'Files shared in chat'}).waitFor();
      assert.equal(new URL(teammatePage.url()).pathname,'/');
      assert.equal(new URL(teammatePage.url()).searchParams.get('project'),projectId);
      const projectSections=teammatePage.getByRole('navigation',{name:'Project sections'});
      assert.equal(await teammatePage.locator('.project-about nav').count(),0);
      await projectSections.getByRole('button',{name:'Chat',exact:true}).click();
      await teammatePage.getByRole('textbox',{name:'Message',exact:true}).waitFor();
      await teammatePage.reload();await teammatePage.getByRole('textbox',{name:'Message',exact:true}).waitFor();
      console.log('Testing OAuth root restoration');
      // Simulate the root landing after OAuth with a valid teammate session.
      // Google itself is not exercised here; verify restoration before loadShell.
      await teammatePage.evaluate(id=>sessionStorage.setItem('nest-workspace-login-return',JSON.stringify({path:`/?view=projects&project=${id}&tab=files`,expires:Date.now()+60_000})),projectId);
      await teammatePage.goto('http://127.0.0.1:5298/');
      console.log('OAuth root navigation returned:',teammatePage.url());
      await teammatePage.getByRole('heading',{name:'Files shared in chat'}).waitFor();
      console.log('OAuth destination is visible');
      assert.equal(new URL(teammatePage.url()).searchParams.get('project'),projectId);
      assert.equal(await teammatePage.evaluate(()=>sessionStorage.getItem('nest-workspace-login-return')),null);


    }catch(error){console.error("Teammate routing regression failed:",error);throw error;}finally{await teammateContext.close();}
    // A visible private agent owned by a teammate can be invited without an onboarding-directory entry.
    console.log('Testing teammate-owned agent invitation');
    const sarahHeaders={'content-type':'application/json',cookie:teammateLogin.headers.get('set-cookie')!.split(';')[0]};
    const teammateAgent=await product.app.request('/api/agents',{method:'POST',headers:sarahHeaders,body:JSON.stringify({name:'Website Developer',visibility:'PRIVATE',modelId:'test-model',workspacePath:join(dir,'website-developer')})});
    console.log('Teammate agent creation returned:',teammateAgent.status);
    assert.equal(teammateAgent.status,201);
    const sharedChat=await (await product.app.request('/api/channels',{method:'POST',headers:sarahHeaders,body:JSON.stringify({name:'Existing shared work',visibility:'PRIVATE'})})).json();
    for(const member of [{subscriberType:'HUMAN',subscriberId:'owner'},{subscriberType:'AGENT',subscriberId:'Website Developer'}]){
      const added=await product.app.request(`/api/channels/${sharedChat.id}/subscribe`,{method:'POST',headers:sarahHeaders,body:JSON.stringify(member)});assert(added.ok,await added.text());
    }
    await page.reload();
    const invitationComposer=page.getByRole('textbox',{name:'Message',exact:true});
    console.log('Filling teammate invitation');
    await invitationComposer.fill('@Website');
    console.log('Waiting for teammate invitation option');
    const invitedOption=page.getByRole('listbox',{name:'Mention people and agents'}).getByRole('option').filter({hasText:'Website Developer'});
    await invitedOption.waitFor();assert.notEqual(await invitedOption.getAttribute('aria-disabled'),'true');
    if(process.env.CI)console.log('TRUSTED_INVITE_DESKTOP_JPEG:'+(await page.screenshot({type:'jpeg',quality:65})).toString('base64'));
    await page.setViewportSize({width:390,height:844});
    if(process.env.CI)console.log('TRUSTED_INVITE_MOBILE_JPEG:'+(await page.screenshot({type:'jpeg',quality:65})).toString('base64'));
    await invitedOption.click();
    // Picking only marks the agent in the draft; it joins when the message is sent.
    await page.getByLabel('Message recipients').getByText('Ask @Website Developer · joins on send').waitFor();
    const isParticipant=async()=>(await (await product.app.request('/api/channels',{headers})).json()).find((c:any)=>c.id===channelId).participants.some((p:any)=>p.subscriberType==='AGENT'&&p.subscriberId==='Website Developer');
    assert.equal(await isParticipant(),false);
    await invitationComposer.pressSequentially(' please review the launch page.');
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await page.getByText(/please review the launch page\./).first().waitFor();
    assert.equal(await isParticipant(),true);
    const unchangedAgent=await (await product.app.request('/api/agents/Website%20Developer',{headers:sarahHeaders})).json();
    assert.equal(unchangedAgent.visibility,'PRIVATE');assert.notEqual(unchangedAgent.ownerHumanId,fixtureOwner);
    await invitationComposer.fill('');
    await page.setViewportSize({width:1440,height:1100});
    const sections=page.getByRole('navigation',{name:'Project sections'});
    assert.equal(new URL(page.url()).searchParams.get('tab'),'chat');
    assert((await page.getByRole('textbox',{name:'Message',exact:true}).getAttribute('placeholder'))?.startsWith('Message to Website launch'));
    await page.getByRole('textbox',{name:'Message',exact:true}).fill('Project kickoff');
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await page.getByText('Project kickoff',{exact:true}).waitFor();
    const composer=page.getByRole('textbox',{name:'Message',exact:true});
    await composer.fill('Remember this project draft');
    await page.getByText('Draft saved on this device',{exact:true}).waitFor();
    await browseProjects(page);
    await page.locator('.project-grid').getByText('Website launch',{exact:true}).click();
    assert.equal(await composer.inputValue(),'Remember this project draft');
    await page.reload();await page.getByRole('heading',{name:'Website launch',level:1,exact:true}).waitFor();
    assert.equal(await composer.inputValue(),'Remember this project draft');
    await page.screenshot({path:join(screenshots,'restored-draft-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await page.locator('.project-context-disclosure').evaluate((node:HTMLDetailsElement)=>{node.open=false;});
    await page.screenshot({path:join(screenshots,'restored-draft-mobile.png'),fullPage:true});
    await page.setViewportSize({width:1440,height:1100});
    await composer.fill('');
    await page.locator('input[type=file]').setInputFiles({name:'brief.txt',mimeType:'text/plain',buffer:Buffer.from('Project acceptance brief')});
    loseFirstMessageResponse=true;
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await page.getByText('Response lost after first message',{exact:false}).waitFor();
    await page.reload();await page.getByRole('heading',{name:'Website launch',level:1,exact:true}).waitFor();
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await page.getByRole('link',{name:'brief.txt',exact:true}).waitFor();
    assert.equal((await (await product.app.request(`/api/events?channelId=${channelId}&type=message.created`,{headers})).json()).filter((e:any)=>e.payload.attachments?.some((file:any)=>file.name==='brief.txt')).length,1,'A restored send reuses the receipt and attachment references');
    await nav.getByRole('button',{name:'Dashboard',exact:true}).click();
    await page.getByRole('button',{name:'Continue your project Website launch',exact:false}).waitFor();
    await page.screenshot({path:join(screenshots,'resume-project-desktop.png'),fullPage:true});
    await page.getByRole('button',{name:'Continue your project Website launch',exact:false}).click();
    await page.locator('.project-context-disclosure').evaluate((node:HTMLDetailsElement)=>{node.open=true;});
    await page.locator('.project-about').getByText('owner',{exact:true}).waitFor();
    for(const username of ['avery.long-name@example.com','jordan@example.com']){
      assert.equal((await product.app.request('/api/humans/invite',{method:'POST',headers,body:JSON.stringify({username,tempPassword:'test-password'})})).status,201);
    }
    await page.getByRole('button',{name:'Add people or agents',exact:true}).click();
    const invitations=page.getByRole('dialog',{name:'Add people or agents',exact:true});
    const inviteSearch=invitations.getByRole('combobox',{name:'Add people or agents'});
    await inviteSearch.click();
    await invitations.getByRole('option').first().waitFor();
    for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
      await page.setViewportSize(viewport);
      const layout=await invitations.getByRole('option').evaluateAll(nodes=>nodes.map(node=>{
        const rect=node.getBoundingClientRect(), parent=node.parentElement!.getBoundingClientRect();
        return {display:getComputedStyle(node).display,width:rect.width,parentWidth:parent.width,left:rect.left,top:rect.top,bottom:rect.bottom};
      }));
      assert.ok(layout.length>1,'Invite fixture includes multiple candidates');
      for(const [index,row] of layout.entries()){
        assert.equal(row.display,'flex','Invite candidates are horizontal rows');
        assert.ok(Math.abs(row.width-row.parentWidth)<20,'Invite candidates fill the list width');
        if(index)assert.ok(row.top>=layout[index-1].bottom-1,'Invite candidates never wrap side by side');
      }
      await page.screenshot({path:join(screenshots,viewport.width<600?'invite-mobile.png':'invite-desktop.png'),fullPage:true});
    }
    await page.setViewportSize({width:1280,height:900});
    await inviteSearch.fill('@Bldr');
    await invitations.getByRole('option').filter({hasText:'Builder'}).click();
    await invitations.getByRole('button',{name:'Add to project',exact:true}).click();
    await invitations.waitFor({state:'hidden'});
    await page.locator('.project-about').getByText('Builder',{exact:true}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('tab'),'chat');
    assert.equal(await page.getByRole('button',{name:'Sharing and advanced settings',exact:true}).count(),0);
    assert.equal(await page.locator('.project-about nav').count(),0);
    const beforeTabs=await sections.boundingBox();
    const beforeTitle=await page.getByRole('heading',{name:'Website launch',exact:true,level:1}).boundingBox();
    assert(beforeTitle && beforeTabs && beforeTabs.y>=beforeTitle.y+beforeTitle.height);
    await page.getByRole('button',{name:'Read full description',exact:true}).click();
    await page.getByRole('button',{name:'Show less',exact:true}).click();
    await sections.getByRole('button',{name:'Files',exact:true}).click();
    await page.getByRole('heading',{name:'Files shared in chat'}).waitFor();
    const afterTabs=await sections.boundingBox();
    assert(beforeTabs&&afterTabs&&Math.abs(beforeTabs.y-afterTabs.y)<2,'Tabs stay in the same project-level position');
    if(process.env.CI)console.log('PROJECT_LAYOUT_FILES_JPEG:'+(await page.screenshot({type:'jpeg',quality:65})).toString('base64'));

    await page.getByRole('link',{name:'brief.txt ↗',exact:true}).waitFor();
    await page.reload();await page.getByRole('heading',{name:'Files shared in chat'}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('tab'),'files');
    await page.goBack();await page.getByRole('button',{name:'Add people or agents',exact:true}).waitFor();
    await sections.getByRole('button',{name:'Chat',exact:true}).click();
    await page.getByText('Project kickoff',{exact:true}).waitFor();
    const sendBounds=await page.getByRole('button',{name:'Send',exact:true}).boundingBox();
    assert(sendBounds && sendBounds.y+sendBounds.height<=1100);
    await page.screenshot({path:join(screenshots,'project-chat.png'),fullPage:true});
    if(process.env.CI)console.log('PROJECT_LAYOUT_CHAT_JPEG:'+(await page.screenshot({type:'jpeg',quality:65})).toString('base64'));
    await page.setViewportSize({width:390,height:844});
    const mobileSend=await page.getByRole('button',{name:'Send',exact:true}).boundingBox();
    assert(mobileSend && mobileSend.y+mobileSend.height<=844);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.locator('.project-context-disclosure').evaluate((node:HTMLDetailsElement)=>{node.open=false;});
    await page.screenshot({path:join(screenshots,'project-chat-mobile.png'),fullPage:true});
    if(process.env.CI)console.log('PROJECT_LAYOUT_MOBILE_JPEG:'+(await page.screenshot({type:'jpeg',quality:65})).toString('base64'));
    await page.setViewportSize({width:1440,height:1100});
    await page.goto(`http://127.0.0.1:5298/?channel=${channelId}`);
    await page.getByRole('navigation',{name:'Project sections'}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('project'),projectId);
    assert.equal(new URL(page.url()).searchParams.get('channel'),null);
    assert.equal(await sections.getByRole('button',{name:'Tasks',exact:true}).count(),0);
    // Historical task links remain functional outside the chat-first navigation.
    await page.goto(`http://127.0.0.1:5298/?view=projects&project=${projectId}&tab=tasks`);
    await page.getByRole('button',{name:'New task +',exact:true}).click();
    await page.getByRole('textbox',{name:'Task title',exact:true}).fill('Build the landing page');
    await page.getByRole('textbox',{name:'Brief',exact:true}).fill('Implement the launch page with keyboard navigation.');
    await page.getByRole('textbox',{name:'Acceptance criteria',exact:true}).fill('Visible keyboard focus. Tests pass.');
    await page.getByRole('combobox',{name:'Assign agent',exact:true}).selectOption('Builder');
    await page.getByRole('button',{name:'Create task',exact:true}).click();
    await page.getByRole('button',{name:'Send to agent',exact:true}).waitFor();
    const deepLink=page.url();assert(new URL(deepLink).searchParams.get('task'));
    await page.reload();await page.getByRole('button',{name:'Send to agent',exact:true}).click();
    await page.getByRole('button',{name:'Load agent responses',exact:true}).waitFor();
    await emit('## First deliverable\nThe landing page is ready. [Review the code](https://example.com/pr/1).');
    await page.getByRole('button',{name:'Load agent responses',exact:true}).click();
    await page.getByRole('button',{name:'Submit this response for review',exact:true}).click();
    await page.getByRole('button',{name:'Approve deliverable',exact:true}).waitFor();
    assert(await page.getByRole('button',{name:'Request changes',exact:true}).isDisabled());
    await page.getByRole('textbox',{name:'Review feedback',exact:true}).fill('Add visible keyboard focus styles.');
    await page.getByRole('button',{name:'Request changes',exact:true}).click();
    await page.getByRole('button',{name:'Send revision to agent',exact:true}).click();
    await page.getByRole('button',{name:'Load agent responses',exact:true}).waitFor();
    await emit('## Revised deliverable\nKeyboard focus styles are included. All tests pass. [Review the code](https://example.com/pr/2).');
    await page.getByRole('button',{name:'Load agent responses',exact:true}).click();
    await page.getByRole('button',{name:'Submit this response for review',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Submit this response for review',exact:true}).count(),1);
    await page.getByRole('button',{name:'Submit this response for review',exact:true}).click();
    await page.getByRole('button',{name:'Approve deliverable',exact:true}).click();
    await page.getByText('Approved by a human. This task is complete.',{exact:true}).waitFor();
    await page.reload();await page.getByText('Approved by a human. This task is complete.',{exact:true}).waitFor();
    assert.equal(await nav.getByRole('button',{name:'Website launch',exact:true}).getAttribute('aria-current'),'page');
    assert.equal(await nav.getByRole('button',{name:'Projects',exact:true}).getAttribute('aria-current'),null);
    await page.screenshot({path:join(screenshots,'project-approved.png'),fullPage:true});
    await nav.getByRole('button',{name:'Projects',exact:true}).click();
    await page.getByText('Existing conversations (2)',{exact:true}).click();
    await page.getByRole('button',{name:'Builder →',exact:true}).click();
    await page.getByRole('heading',{name:'Builder',exact:true}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('view'),null);
    assert.equal(await page.locator('.channel-list').getByText('# Website launch',{exact:true}).count(),0);
    assert.equal(await nav.getByRole('button',{name:'Projects',exact:true}).getAttribute('aria-current'),'page');
    await page.goBack();await page.getByRole('heading',{name:'Projects',exact:true}).waitFor();
    await page.goBack();await page.getByText('Approved by a human. This task is complete.',{exact:true}).waitFor();

    await browseProjects(page);await page.getByRole('heading',{name:'Projects',exact:true}).waitFor();
    for(const viewport of [{width:1440,height:1100},{width:390,height:844}]){
      await page.setViewportSize(viewport);
      const summary=page.locator('.project-summary').filter({has:page.getByRole('heading',{name:'Website launch',exact:true})}).locator('p');
      await summary.waitFor();
      const size=await summary.evaluate(node=>({height:node.getBoundingClientRect().height,lineHeight:parseFloat(getComputedStyle(node).lineHeight),fullHeight:node.scrollHeight,text:node.textContent}));
      assert.ok(size.height<=size.lineHeight*3+1,'Project summary is limited to three lines');
      assert.ok(size.fullHeight>size.height,'Long description is visually clipped');
      assert.equal(size.text,aiBrief,'Full description remains available in project data');
      await page.screenshot({path:join(screenshots,viewport.width<600?'project-summary-mobile.png':'project-summary-desktop.png'),fullPage:true});
    }
    await page.setViewportSize({width:1440,height:1100});
    await page.goBack();await page.getByText('Approved by a human. This task is complete.',{exact:true}).waitFor();
    await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'New task +',exact:true}).waitFor({state:'visible'});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:join(screenshots,'project-mobile.png'),fullPage:true});
    await page.getByRole('button',{name:'Menu',exact:true}).click();assert.equal(await nav.getByRole('button',{name:'Website launch',exact:true}).getAttribute('aria-current'),'page');
    assert.deepEqual(errors,[]);
    const id=new URL(deepLink).searchParams.get('project')!;
    const detail=product.store.projects.detail(product.store.projects.project(id)!);
    assert.equal(detail.tasks[0].status,'done');assert.equal(detail.deliverables.length,2);assert.equal(detail.reviews.length,2);
    await page.setViewportSize({width:1440,height:1100});
    await browseProjects(page);
    await page.getByRole('button',{name:'New project +',exact:true}).click();
    await page.getByRole('textbox',{name:'Message',exact:true}).fill('Just a name');
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('nest:project-draft:'+encodeURIComponent(localStorage.getItem('fixture-owner')??''))??'null')?.text==='Just a name');
    await page.reload();await page.getByRole('heading',{name:'New project',exact:true}).waitFor();
    assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Just a name');
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.waitForFunction(()=>document.activeElement?.textContent==='New project +');
    await page.getByRole('button',{name:'New project +',exact:true}).click();
    assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Just a name');
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await page.getByRole('heading',{name:'Just a name',level:1,exact:true}).waitFor();
    const solo=product.store.projects.projects((await (await product.app.request('/api/auth/me',{headers})).json()).id).find(project=>project.name==='Just a name')!;
    assert.equal(solo.description,'Just a name');
    // The sidebar is a bounded shortcut list. The directory owns the full catalog.
    for(const name of ['Design system','Launch comms','Customer research','Partnerships','Product strategy','Website analytics','Quarterly planning','A long project name for cross-functional collaboration across the whole team']){
      const response=await product.app.request('/api/projects',{method:'POST',headers,body:JSON.stringify({id:crypto.randomUUID(),name,collaboration:'team'})});assert.equal(response.status,201);
    }
    await page.reload();await page.getByRole('heading',{name:'Just a name',level:1,exact:true}).waitFor();
    const shortcuts=nav.getByRole('list',{name:'Project shortcuts'});
    await page.waitForFunction(()=>document.querySelectorAll('.project-navigation-link').length===5);
    assert.equal(await shortcuts.locator('.project-navigation-link').count(),5);
    assert.equal(await shortcuts.getByRole('button',{name:'Just a name',exact:true}).getAttribute('aria-current'),'page','Active project stays visible outside the newest five');
    await page.screenshot({path:join(screenshots,'project-navigation-desktop.png'),fullPage:true});
    const currentUrl=page.url();
    await nav.getByRole('button',{name:'Collapse projects',exact:true}).click();
    assert.equal(page.url(),currentUrl,'Disclosure does not navigate');
    assert.equal(await nav.getByRole('button',{name:'Expand projects',exact:true}).getAttribute('aria-expanded'),'false');
    assert(!(await shortcuts.isVisible()));
    await nav.getByRole('button',{name:'Expand projects',exact:true}).focus();await page.keyboard.press('Enter');
    assert(await shortcuts.isVisible());
    await shortcuts.getByRole('button',{name:'View all projects',exact:true}).click();
    await page.getByRole('heading',{name:'Projects',level:1,exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelectorAll('.project-grid .project-summary').length===10);
    // Personal ordering uses real API writes, survives reload, and keeps open/star actions separate.
    await page.getByRole('button',{name:'Star project Website launch',exact:true}).click();
    await page.getByRole('region',{name:'Starred projects',exact:true}).waitFor();
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Unstar project Website launch');
    const starred=await (await product.app.request('/api/projects',{headers})).json();
    assert.equal(starred[0].name,'Website launch');assert.equal(starred[0].starred,true);
    await page.reload();await page.getByRole('button',{name:'Unstar project Website launch',exact:true}).waitFor();
    for(const viewport of [{width:1440,height:1100},{width:390,height:844}]){
      await page.setViewportSize(viewport);
      assert.equal(await page.getByRole('button',{name:'Unstar project Website launch',exact:true}).getAttribute('aria-pressed'),'true');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(process.env.CI)console.log(`PROJECT_ORDER_${viewport.width<600?'MOBILE':'DESKTOP'}_JPEG:`+(await page.screenshot({type:'jpeg',quality:75})).toString('base64'));
    }
    await page.getByRole('button',{name:'Unstar project Website launch',exact:true}).click();
    await page.getByRole('button',{name:'Star project Website launch',exact:true}).waitFor();
    assert.equal(await page.getByRole('region',{name:'Starred projects',exact:true}).count(),0);
    await page.setViewportSize({width:1440,height:1100});
    await page.getByRole('textbox',{name:'Search projects',exact:true}).fill('Website launch');
    await page.waitForFunction(()=>document.querySelectorAll('.project-grid .project-summary').length===1);
    await page.locator('.project-grid .project-summary-open').click();
    await page.getByRole('heading',{name:'Website launch',level:1,exact:true}).waitFor();
    assert.equal(await shortcuts.getByRole('button',{name:'Website launch',exact:true}).getAttribute('aria-current'),'page');
    assert.equal(await nav.locator('[aria-current="page"]').count(),1,'Only the current destination is marked as a page');
    await nav.getByRole('button',{name:'Dashboard',exact:true}).click();
    await page.getByRole('heading',{name:'Dashboard',level:1,exact:true}).waitFor();
    assert(await shortcuts.isVisible(),'Project shortcuts stay available outside Projects');
    await page.screenshot({path:join(screenshots,'project-navigation-dashboard.png'),fullPage:true});
    const desktopShortcut=await shortcuts.locator('.project-navigation-link').nth(1).innerText();
    await shortcuts.locator('.project-navigation-link').nth(1).click();
    await page.getByRole('heading',{name:desktopShortcut.trim().replace(/^#\s*/,''),level:1,exact:true}).waitFor();
    await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Menu',exact:true}).click();
    assert(await shortcuts.isVisible());assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.waitForFunction(()=>document.querySelector('.sidebar-mobile-open')!.getBoundingClientRect().x>=0);
    await page.screenshot({path:join(screenshots,'project-navigation-mobile.png'),fullPage:true});
    await shortcuts.getByRole('button',{name:'New project',exact:true}).click();
    await page.getByRole('heading',{name:'New project',level:1,exact:true}).waitFor();
    assert.equal(await page.locator('.sidebar-mobile-open').count(),0,'Selecting a mobile destination closes the drawer');
    assert.equal(new URL(page.url()).searchParams.get('create'),'project');
    await page.setViewportSize({width:1440,height:1100});
    assert.equal(await shortcuts.getByRole('button',{name:'New project',exact:true}).getAttribute('aria-current'),'page');
    assert.deepEqual(errors,[]);
    await page.goto(`http://127.0.0.1:5298/?view=projects&project=${projectId}&tab=chat`);
    await page.getByRole('button',{name:'Edit project details',exact:true}).click();
    const settings=page.getByRole('form',{name:'Edit project details',exact:true});
    await settings.getByRole('textbox',{name:'Project name',exact:true}).fill('Autumn launch');
    await settings.getByRole('textbox',{name:'Project description',exact:true}).fill('Plan the autumn website launch with our team.');
    await page.screenshot({path:join(screenshots,'project-settings-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:join(screenshots,'project-settings-mobile.png'),fullPage:true});
    await settings.getByRole('button',{name:'Save changes',exact:true}).click();
    await page.getByRole('heading',{name:'Autumn launch',level:1,exact:true}).waitFor();
    await page.reload();await page.getByRole('heading',{name:'Autumn launch',level:1,exact:true}).waitFor();
    await page.setViewportSize({width:1440,height:1100});
    assert.equal(await nav.getByRole('button',{name:'Autumn launch',exact:true}).getAttribute('aria-current'),'page');
    await page.screenshot({path:join(screenshots,'project-renamed-desktop.png'),fullPage:true});
    const legacyId=crypto.randomUUID(),owner=(await (await product.app.request('/api/auth/me',{headers})).json()).id;
    const legacy={id:legacyId,name:'Pending legacy setup',description:'Original reserved brief',members:[],collaboration:'team'};
    assert.equal((await product.app.request('/api/projects',{method:'POST',headers,body:JSON.stringify(legacy)})).status,201);
    await page.evaluate(value=>sessionStorage.setItem('nest-new-project',JSON.stringify(value)),{...legacy,ownerId:owner,submitted:true});
    await nav.getByRole('list',{name:'Project shortcuts'}).getByRole('button',{name:'New project',exact:true}).click();
    await page.getByText('Finish your previous project setup before starting another.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Retry creation',exact:true}).click();
    await page.getByRole('heading',{name:'Pending legacy setup',level:1,exact:true}).waitFor();
    const personalAgent=await (await product.app.request('/api/agents/Builder',{headers})).json();
    product.store.db.prepare('INSERT INTO product_personal_agents(owner_id,id,name,character,brief,model_id,runner_id,workspace_path,agent_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(owner,crypto.randomUUID(),'Builder','puff','','test-model','fixture-runner',join(dir,'workspace'),personalAgent.id,Date.now());
    await nav.getByRole('list',{name:'Project shortcuts'}).getByRole('button',{name:'New project',exact:true}).click();
    await page.getByText('will join and help you get started.',{exact:false}).waitFor();
    await page.screenshot({path:join(screenshots,'personal-agent-default-desktop.png'),fullPage:true});
    await page.getByRole('textbox',{name:'Message',exact:true}).fill('Plan the next launch');
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await page.getByRole('heading',{name:'Plan the next launch',level:1,exact:true}).waitFor();
    const personalProject=product.store.projects.project(new URL(page.url()).searchParams.get('project')!)!;
    const delivered=await (await product.app.request(`/api/events?channelId=${personalProject.channelId}&type=message.created`,{headers})).json();
    assert.equal(delivered[0].payload.text,'Plan the next launch');assert.equal(delivered[0].payload.targetAgentName,'Builder');
    await page.locator('.project-about').getByText('Builder',{exact:true}).waitFor();
    await page.goto(`http://127.0.0.1:5298/?view=projects&project=${personalProject.id}&tab=members`);
    await page.getByRole('textbox',{name:'Message',exact:true}).waitFor();
    assert.equal(await page.getByRole('navigation',{name:'Project sections'}).getByRole('button',{name:'Members',exact:true}).count(),0);
    await page.getByRole('textbox',{name:'Message',exact:true}).fill('Help organize our Trello cards');
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await page.getByRole('button',{name:'Connect Trello',exact:true}).waitFor();
    await page.getByRole('textbox',{name:'Message',exact:true}).fill('Keep this draft during authorization');
    await page.getByText('Draft saved on this device',{exact:true}).waitFor();
    await page.screenshot({path:join(screenshots,'contextual-connection-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await page.locator('.project-context-disclosure').evaluate((node:HTMLDetailsElement)=>{node.open=false;});
    const withHint=await page.getByRole('button',{name:'Send',exact:true}).boundingBox();assert(withHint&&withHint.y+withHint.height<=844);
    await page.getByText('Help organize our Trello cards',{exact:true}).scrollIntoViewIfNeeded();
    await page.screenshot({path:join(screenshots,'contextual-connection-mobile.png'),fullPage:true});
    await page.route('https://connect.example.test/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<h1>Synthetic authorization screen</h1>'}));
    await page.getByRole('button',{name:'Connect Trello',exact:true}).click();
    await page.getByRole('heading',{name:'Synthetic authorization screen'}).waitFor();assert.equal(linkOwner,owner);
    linked=true;await page.goto('http://127.0.0.1:5298/?status=success&connected_account_id=synthetic-account');await page.getByRole('textbox',{name:'Message',exact:true}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('project'),personalProject.id);
    assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Keep this draft during authorization');
    await page.getByText('Keep this draft during authorization',{exact:true}).waitFor();
    await page.waitForTimeout(500);assert.equal(await page.getByRole('button',{name:'Connect Trello',exact:true}).count(),0,'Connected accounts are not suggested again');
    assert.deepEqual(errors,[]);
    console.log('PASS: chat-first creation, no empty records, inferred metadata, @ invitations, creation/message response loss, draft reload, owner settings and legacy setup recovery.');
    console.log('PASS: nested project navigation, keyboard disclosure, bounded shortcuts with active project, full directory search, cross-view access, single current page and mobile drawer.');
    console.log('PASS: first-message creation, @ selection, roster retry, persistent drafts, exact creation/send retry and desktop/mobile screens.');
    console.log(`PASS: automatic private chat, invited-user discovery, uploads/files, members, chat-first project tabs, legacy links, standalone chats, task dispatch/revision/approval, persistence, history and mobile. Screenshots: ${screenshots}`);
  } catch (error) { console.error("Project browser regression failed:", error); throw error; } finally {await browser.close();}
} finally {server.kill('SIGTERM');product.store.close();engine.db.close();rmSync(dir,{recursive:true,force:true});}
