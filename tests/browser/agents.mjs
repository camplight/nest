import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
const uiRequire = createRequire(join(process.cwd(), 'apps/user-ui/package.json'));
const viteCli = join(dirname(uiRequire.resolve('vite/package.json')), 'bin/vite.js');
const screenshotDir = mkdtempSync(join(tmpdir(), 'nest-agents-'));
const base = 'http://127.0.0.1:5297';
const server = spawn(process.execPath, [viteCli, '--host', '127.0.0.1', '--port', '5297', '--strictPort'], { cwd: join(process.cwd(), 'apps/user-ui'), stdio: 'pipe' });
server.stderr.on('data', chunk => process.stderr.write(chunk));
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('UI server readiness timeout')), 20000);
    server.on('error', error => { clearTimeout(timeout); reject(error); });
    server.on('exit', code => { clearTimeout(timeout); reject(new Error(`UI server exited: ${code}`)); });
    server.stdout.on('data', chunk => { if (chunk.toString().includes('5297')) { clearTimeout(timeout); resolve(); } });
  });
const browser = await chromium.launch({headless:true});
try {
const page = await browser.newPage({viewport:{width:1440,height:1100}});
page.setDefaultTimeout(10000);
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const agents=[{name:'NestSystem',description:'Your partner in building Nest.',runtimeState:'RUNNING',mode:'WRAPPED',workspacePath:'/workspace/nest',visibility:'PUBLIC'}, {name:'Research & Design',description:'Research the next release.',runtimeState:'STOPPED',mode:'CLASSIC',modelId:'test-model',systemInstructions:'Research carefully.',enabledSkills:['research'],visibility:'PRIVATE',ownerHumanId:'me'}, {name:'PrivateAgent',visibility:'PRIVATE',ownerHumanId:'other',mode:'CLASSIC'}];
let releaseNotifications;
const notificationGate=new Promise(resolve=>{releaseNotifications=resolve;});
let fullHealthRequests=0;
let connectionRequests=0;
let failConnections=true;
let releaseConnections;
const connectionGate=new Promise(resolve=>{releaseConnections=resolve;});
const channels=[{id:'chat',name:'general',visibility:'PUBLIC',participants:[]}];
const chartFixtures=[
 {id:'openai/reasoner-fixture',name:'OpenAI fixture',score:68,input:3,output:9},
 {id:'anthropic/claude-fixture',name:'Claude fixture',score:70,input:4,output:20},
 {id:'z-ai/glm-5.3',name:'GLM fixture',score:60,input:1,output:2},
 {id:'deepseek/value-fixture',name:'DeepSeek fixture',score:40,input:0.2,output:0.4},
];
let malformedDirectory=false;
let modelProviders=[{id:'openrouter',label:'OpenRouter'}];let lastCheckedModel='';
let malformedCatalog=false;let failModels=false;let failBenchmarks=false;let failSave=false;const writes=[];
await page.route('**/api/**',async route=>{
 const path=new URL(route.request().url()).pathname; let data=[];
 if(path==='/api/branding')data={displayName:'Camplight',logoUrl:'/brand/camplight-logo-white.svg',primaryColor:'#350956',accentColor:'#ff7557',backgroundColor:'#f8f4ff'};
 else if(path==='/api/auth/me')data={id:'me',username:'admin'};
 else if(path==='/api/agent-models'){
 if(failModels)return route.fulfill({status:503,json:{error:'Unavailable'}});
 data={models:[{id:'kimi',name:'moonshotai/kimi-k3',provider:'openrouter',reference:'openrouter:moonshotai/kimi-k3'},{id:'gemini',name:'google/gemini-2.5-flash',provider:'openrouter',reference:'openrouter:google/gemini-2.5-flash'}],defaultModel:'openrouter:moonshotai/kimi-k3'};
 }
 else if(path==='/api/openrouter-models'&&malformedCatalog)data=[];
 else if(path==='/api/openrouter-models')data={models:[{id:'moonshotai/kimi-k3',name:'Kimi fixture',description:'Synthetic test catalog. Text tools.',tools:true,vision:false,reasoning:true,context:128000,inputPrice:1,outputPrice:2},{id:'google/gemini-2.5-flash',name:'Gemini fixture',description:'Synthetic test catalog. Images and tools.',tools:true,vision:true,reasoning:true,context:1000000,inputPrice:0.3,outputPrice:2.5},...chartFixtures.map(m=>({id:m.id,name:m.name,description:'Synthetic benchmark fixture',tools:true,vision:false,reasoning:true,context:128000,inputPrice:m.input,outputPrice:m.output}))],fetchedAt:1793200000000,stale:false};
 else if(path.endsWith('/model-benchmarks')){return route.fulfill(failBenchmarks?{status:503,json:{error:'Unavailable'}}:{json:{models:[{id:'moonshotai/kimi-k3',intelligence:35},{id:'google/gemini-2.5-flash',intelligence:45},...chartFixtures.map(m=>({id:m.id,intelligence:m.score}))],fetchedAt:1793300000000,asOf:'2026-10-29T00:00:00Z',stale:false}});}
 else if(path.endsWith('/model-providers'))data={providers:modelProviders};
 else if(path.endsWith('/compatible-models')){const m=(id,name,created,extra={})=>({id:'accounts/fireworks/'+id,name,description:'Synthetic Fireworks fixture.',context:1048576,tools:true,vision:false,created,route:id.startsWith('routers/'),...extra});
  data={provider:'Fireworks',fetchedAt:1793200000000,stale:false,models:[m('models/kimi-k3','Kimi fixture',6,{vision:true}),m('models/deepseek-v4p1-flash','DeepSeek fixture',5,{vision:true}),m('models/glm-5p3','GLM fixture',4),m('models/minimax-m3','MiniMax fixture',3),m('models/gpt-oss-120b','gpt-oss fixture',2,{context:131072}),m('routers/glm-5p3-fast','GLM fixture (fast)',4)]};}
 else if(path.endsWith('/model-check')){const model=route.request().postDataJSON().model;lastCheckedModel=model;
  if(model==='openai-compatible:accounts/fireworks/models/glm-5p3')return route.fulfill({json:{reference:model,provider:'Fireworks',latencyMs:250,tools:true}});
  return route.fulfill(model==='google/gemini-2.5-flash'?{json:{reference:'openrouter:'+model,latencyMs:250,tools:true}}:{status:422,json:{error:'Synthetic check failed; saved model unchanged'}});}
 else if(path==='/api/events'){await notificationGate;data=[];}
 else if(path==='/api/mentions')data={items:[]};
 else if(path==='/api/projects/dashboard')data={projects:[],tasks:{total:0,finished:0,needsReview:0,changesRequested:0},reviews:[],changes:[]};
 else if(path==='/api/community/skills')data={skills:[],total:0,offset:0,limit:8};
 else if(path==='/api/onboarding/summary')data={setup:null};
 else if(path==='/api/onboarding'){fullHealthRequests++;return route.fulfill({status:503,json:{error:'Health is unavailable'}});}
 else if(path==='/api/integrations/config'){
 connectionRequests++;await connectionGate;
 return route.fulfill(failConnections?{status:503,json:{error:'Unavailable'}}:{json:{configured:false}});
 }
 else if(path==='/api/collaboration/agents')data=malformedDirectory?[]:{items:[]};
 else if(path==='/api/agents')data=agents;
 else if(path.startsWith('/api/agents/')){
 const name=decodeURIComponent(path.slice('/api/agents/'.length));const agent=agents.find(a=>a.name===name);
 if(!agent)return route.fulfill({status:404,json:{error:'Not found'}});
 if(route.request().method()==='PATCH'){
 if(failSave)return route.fulfill({status:403,json:{error:'Forbidden'}});
 const changes=route.request().postDataJSON();writes.push(changes);Object.assign(agent,changes);data={ok:true};
 }else data=agent;
 } else if(path==='/api/humans')data=[{username:'admin'}];
 else if(path==='/api/channels/direct/human-agent'){
 const name=route.request().postDataJSON().agentName;
 const chat={id:'agent-first',name:'direct-first',kind:'HUMAN_AGENT_DM',visibility:'PRIVATE',ownerHumanId:'me',canPost:true,participants:[{subscriberType:'HUMAN',subscriberId:'admin'},{subscriberType:'AGENT',subscriberId:name}]};channels.push(chat);data=chat;
 } else if(path==='/api/channels'&&route.request().method()==='POST'){
 const chat={id:'agent-second',...route.request().postDataJSON(),ownerHumanId:'me',canPost:true,participants:[]};channels.push(chat);data=chat;
 } else if(path.endsWith('/subscribe')){channels.find(c=>path.includes(c.id)).participants.push(route.request().postDataJSON());data={ok:true};}
 else if(path==='/api/channels')data=channels;
 else if(path.match(/^\/api\/channels\/[^/]+$/))data=channels.find(c=>path.endsWith('/'+c.id))??{};
 await route.fulfill({json:data});
});
await page.routeWebSocket('**/ws',()=>{});
await page.goto(`${base}/`);
await page.getByRole('heading',{name:'Dashboard',exact:true}).waitFor();
await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'All agents',exact:true}).click();
await page.getByRole('button',{name:'Manage NestSystem'}).waitFor();
assert.equal(await page.getByText('Loading agents…',{exact:true}).count(),0);
releaseNotifications();
assert.equal(new URL(page.url()).searchParams.get('view'),'agents');
assert.equal(await page.getByRole('navigation').getByRole('button',{name:'Agents',exact:true}).getAttribute('aria-current'),'page');
assert.equal(await page.getByText('PrivateAgent',{exact:true}).count(),0);
await page.waitForFunction(()=>Array.from(document.querySelectorAll('.agent-portrait img')).every(i=>i.complete&&i.naturalWidth===305));
await page.screenshot({path:join(screenshotDir, 'nest-agents-directory.png'),fullPage:true});
await page.getByRole('button',{name:'Manage Research & Design',exact:true}).focus();
await page.keyboard.press('Enter');
await page.getByLabel('About this agent',{exact:true}).waitFor();
assert.equal(new URL(page.url()).searchParams.get('agent'),'Research & Design');
await page.reload();await page.getByLabel('About this agent',{exact:true}).waitFor();
assert.equal(fullHealthRequests,0);
assert.equal(await page.getByLabel('Additional instructions').isVisible(),false);
assert.equal(await page.getByText('Runtime details',{exact:true}).isVisible(),false);
// Connected apps load only when that workspace tab is selected.
assert.equal(connectionRequests,0);
await page.getByRole('navigation',{name:'Research & Design workspace'}).getByRole('button',{name:'Connected apps',exact:true}).click();
await page.getByRole('status').filter({hasText:'Loading connection settings'}).waitFor();
releaseConnections();await page.getByRole('button',{name:'Retry connections'}).waitFor();
failConnections=false;await page.getByRole('button',{name:'Retry connections'}).click();
await page.getByRole('heading',{name:'App connections are being prepared'}).waitFor();
await page.getByRole('navigation',{name:'Research & Design workspace'}).getByRole('button',{name:'Settings',exact:true}).click();
await page.locator('.agent-advanced > summary').focus();await page.keyboard.press('Enter');
await page.getByLabel('Additional instructions',{exact:true}).waitFor();
assert.equal(await page.getByRole('textbox',{name:'Name',exact:true}).count(),0);
assert.equal(await page.getByRole('combobox',{name:'Language model',exact:true}).count(),0);
await page.locator('.model-picker-toggle').click();
await page.locator('.model-value-chart').getByRole('button',{name:/Gemini fixture: intelligence/}).focus();await page.keyboard.press('Enter');
await page.getByRole('button',{name:'Connect',exact:true}).click();
await page.getByRole('status').filter({hasText:'Tool-call check passed'}).waitFor();
await page.getByLabel('About this agent',{exact:true}).fill('Updated research description');
await page.getByLabel('Additional instructions',{exact:true}).fill('Deliver sources and evidence.');
await page.getByRole('button',{name:'Save settings'}).click();await page.getByText('Settings saved.',{exact:true}).waitFor();
assert.deepEqual(writes.at(-1),{description:'Updated research description',systemInstructions:'Deliver sources and evidence.',modelId:'openrouter:google/gemini-2.5-flash'});
await page.reload();assert.equal(await page.getByLabel('About this agent',{exact:true}).inputValue(),'Updated research description');
assert((await page.locator('.model-picker-toggle').textContent()).includes('openrouter:google/gemini-2.5-flash'));
// Conversation memory: the engine default reads as summarized; only the existing modes are offered.
await page.locator('.agent-advanced > summary').click();
const memory=page.getByRole('group',{name:'Conversation memory',exact:true});
assert(await memory.getByRole('radio',{name:/Summarized memory/}).isChecked());
assert.equal(await memory.getByRole('radio',{name:/No memory/}).count(),0,'No memory is offered only to agents already using it');
assert.equal(await memory.getByRole('radio',{name:/Full history, summarized when long/}).count(),1,'Auto-summarized full history is offered');
await memory.getByRole('radio',{name:/Full chat history/}).check();
await page.getByText('Unsaved changes',{exact:true}).waitFor();
await memory.scrollIntoViewIfNeeded();await page.screenshot({path:join(screenshotDir,'nest-agent-memory-desktop.png')});
await page.setViewportSize({width:390,height:844});await memory.scrollIntoViewIfNeeded();await page.screenshot({path:join(screenshotDir,'nest-agent-memory-mobile.png')});
assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await page.setViewportSize({width:1440,height:1100});
await page.getByRole('button',{name:'Save settings'}).click();await page.getByText('Settings saved.',{exact:true}).waitFor();
assert.deepEqual(writes.at(-1),{description:'Updated research description',systemInstructions:'Deliver sources and evidence.',memoryContextMode:'FULL_CHANNEL_EVENTS'});
await page.reload();await page.locator('.agent-advanced > summary').click();
assert(await page.getByRole('group',{name:'Conversation memory',exact:true}).getByRole('radio',{name:/Full chat history/}).isChecked());
// Stream replies: offered only when the engine reports the per-agent setting; off until someone turns it on.
const streamReplies=()=>page.getByRole('checkbox',{name:/Stream replies/});
assert.equal(await streamReplies().count(),0,'an engine without the setting offers no toggle');
agents.find(a=>a.name==='Research & Design').streamReplies=false;
await page.reload();await page.locator('.agent-advanced > summary').click();
assert.equal(await streamReplies().isChecked(),false);
await streamReplies().check();
await page.getByText('Unsaved changes',{exact:true}).waitFor();
await streamReplies().scrollIntoViewIfNeeded();await page.screenshot({path:join(screenshotDir,'nest-agent-stream-replies-desktop.png')});
await page.getByRole('button',{name:'Save settings'}).click();await page.getByText('Settings saved.',{exact:true}).waitFor();
assert.deepEqual(writes.at(-1),{description:'Updated research description',systemInstructions:'Deliver sources and evidence.',streamReplies:true});
await page.reload();await page.locator('.agent-advanced > summary').click();
assert.equal(await streamReplies().isChecked(),true);
failSave=true;await page.getByLabel('About this agent',{exact:true}).fill('Retain on error');await page.getByRole('button',{name:'Save settings'}).click();await page.getByRole('alert').filter({hasText:'Forbidden'}).waitFor();assert.equal(await page.getByLabel('About this agent',{exact:true}).inputValue(),'Retain on error');
await page.getByLabel('About this agent',{exact:true}).fill('Updated research description');failSave=false;
await page.reload();await page.locator('.agent-advanced > summary').click();await page.locator('.model-picker-toggle').waitFor();
assert.equal(await page.getByLabel('Search OpenRouter models').isVisible(),false);
assert.equal(await page.locator('.model-picker').getAttribute('open'),null);
if(process.env.CI)console.log('MODEL_PICKER_COLLAPSED_JPEG:'+(await page.locator('.model-picker').screenshot({type:'jpeg',quality:65})).toString('base64'));
await page.locator('.model-picker-toggle').focus();await page.keyboard.press('Enter');
await page.locator('.model-options').getByRole('button',{name:/Gemini fixture/}).click();
await page.getByRole('button',{name:'Connect',exact:true}).click();
await page.getByRole('status').filter({hasText:'Tool-call check passed'}).waitFor();
assert((await page.locator('.model-picker-toggle').textContent()).includes('Gemini fixture'));
await page.getByLabel('Exact OpenRouter model ID').fill('vendor/missing');
await page.getByRole('button',{name:'Connect',exact:true}).click();
await page.getByRole('status').filter({hasText:'Synthetic check failed'}).waitFor();
assert((await page.locator('.model-picker-toggle').textContent()).includes('Gemini fixture'));
await page.getByLabel('Image input',{exact:true}).check();
assert.equal(await page.getByRole('button',{name:/Kimi fixture/}).count(),0);
await page.getByLabel('Image input',{exact:true}).uncheck();
await page.locator('.model-options').getByRole('button',{name:/Gemini fixture/}).click();
await page.getByLabel('Search OpenRouter models').fill('nothing matches');
await page.getByText('No matching tool-capable models.',{exact:false}).waitFor();
await page.getByLabel('Search OpenRouter models').fill('');
await page.screenshot({path:join(screenshotDir, 'nest-agent-details.png'),fullPage:true});
if(process.env.CI)console.log('MODEL_PICKER_DESKTOP_JPEG:'+ (await page.locator('.model-picker').screenshot({type:'jpeg',quality:65})).toString('base64'));

await page.setViewportSize({width:390,height:844});await page.screenshot({path:join(screenshotDir,'nest-agent-model-mobile.png'),fullPage:true});
assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await page.getByRole('button',{name:'Connect',exact:true}).click();await page.getByRole('status').filter({hasText:'Tool-call check passed'}).waitFor();
if(process.env.CI){await page.setViewportSize({width:390,height:1700});console.log('MODEL_PICKER_MOBILE_JPEG:'+(await page.locator('.model-picker').screenshot({type:'jpeg',quality:65})).toString('base64'));}
await page.setViewportSize({width:1440,height:1100});
await page.locator('.model-picker-toggle').click();assert.equal(await page.getByLabel('Exact OpenRouter model ID').isVisible(),false);
malformedCatalog=true;await page.reload();await page.locator('.agent-advanced > summary').click();await page.locator('.model-picker-toggle').click();await page.getByRole('button',{name:'Retry catalog'}).waitFor();
assert(await page.getByLabel('About this agent',{exact:true}).isEnabled());
malformedCatalog=false;await page.getByRole('button',{name:'Retry catalog'}).click();await page.locator('.model-options').getByRole('button',{name:/Gemini fixture/}).waitFor();
failBenchmarks=true;await page.reload();await page.locator('.agent-advanced > summary').click();await page.locator('.model-picker-toggle').click();
await page.getByRole('button',{name:'Retry scores',exact:true}).waitFor();
assert(await page.getByLabel('Exact OpenRouter model ID').isEnabled());
failBenchmarks=false;await page.getByRole('button',{name:'Retry scores',exact:true}).click();await page.locator('.model-value-chart').waitFor();
// With an OpenRouter and a Fireworks key the picker offers both; Fireworks has no OpenRouter catalog or wording.
modelProviders=[{id:'openrouter',label:'OpenRouter'},{id:'openai-compatible',label:'Fireworks'}];
await page.reload();await page.locator('.agent-advanced > summary').click();await page.locator('.model-picker-toggle').click();
await page.getByRole('group',{name:'Model provider'}).getByRole('button',{name:'Fireworks',exact:true}).click();
assert.equal(await page.getByLabel('Search OpenRouter models').count(),0);
assert.equal(await page.getByRole('link',{name:/Compare on OpenRouter/}).count(),0);
assert.equal(await page.getByLabel('Exact Fireworks model ID').inputValue(),'','An OpenRouter model is not shown as a Fireworks ID');
// A few suggested Fireworks models as cards, newest first and without routes.
const fireworksCards=page.locator('.model-options .model-option');
await fireworksCards.first().waitFor();
assert.deepEqual(await fireworksCards.locator('strong').allTextContents(),['Kimi fixture','DeepSeek fixture','GLM fixture','MiniMax fixture']);
await page.locator('.model-options').getByRole('button',{name:/GLM fixture/}).click();
assert.equal(await page.getByLabel('Exact Fireworks model ID').inputValue(),'accounts/fireworks/models/glm-5p3');
await page.getByRole('button',{name:'Connect',exact:true}).click();
await page.getByRole('status').filter({hasText:'Tool-call check passed on Fireworks'}).waitFor();
assert.equal(lastCheckedModel,'openai-compatible:accounts/fireworks/models/glm-5p3');
assert((await page.locator('.model-picker-toggle').textContent()).includes('Choose a Fireworks model'));
await page.getByRole('group',{name:'Model provider'}).getByRole('button',{name:'OpenRouter',exact:true}).click();
await page.getByLabel('Search OpenRouter models').waitFor();
// A Fireworks-only agent sees no provider switch and no OpenRouter catalog, scores or links.
modelProviders=[{id:'openai-compatible',label:'Fireworks'}];
await page.reload();await page.locator('.agent-advanced > summary').click();await page.locator('.model-picker-toggle').click();
await page.getByLabel('Exact Fireworks model ID').waitFor();
assert.equal(await page.getByRole('group',{name:'Model provider'}).count(),0);
assert(!(await page.locator('.model-picker-content').textContent()).includes('OpenRouter'));
assert.equal(await page.locator('.model-value-chart').count(),0);
await page.getByRole('link',{name:/Compare on Fireworks/}).waitFor();
// Browse all lists every model, routes included, with search and the image filter.
await page.getByRole('button',{name:'Browse all 6 models',exact:true}).click();
assert.equal(await page.locator('.model-options .model-option').count(),6);
await page.getByLabel('Search Fireworks models').fill('gpt');
assert.deepEqual(await page.locator('.model-options .model-option strong').allTextContents(),['gpt-oss fixture']);
await page.getByLabel('Search Fireworks models').fill('');
await page.getByLabel('Image input',{exact:true}).check();
assert.equal(await page.locator('.model-options .model-option').count(),2);
await page.getByLabel('Image input',{exact:true}).uncheck();
await page.getByRole('button',{name:'Show suggestions',exact:true}).click();
assert.equal(await page.locator('.model-options .model-option').count(),4);
await page.screenshot({path:join(screenshotDir,'nest-agent-model-fireworks.png'),fullPage:true});
modelProviders=[{id:'openrouter',label:'OpenRouter'}];
await page.locator('.agents-page').getByRole('button',{name:'All agents'}).click();await page.getByRole('button',{name:'Manage NestSystem'}).click();
await page.locator('.agent-advanced > summary').click();await page.getByText('This wrapped agent manages',{exact:false}).waitFor();assert.equal(await page.getByLabel('Additional instructions').count(),0);
await page.getByLabel('About this agent',{exact:true}).fill('Wrapped description');
await page.getByRole('button',{name:'Save settings'}).click();await page.getByText('Settings saved.',{exact:true}).waitFor();
assert.deepEqual(writes.at(-1),{description:'Wrapped description'});
await page.goBack();await page.getByRole('heading',{name:'Agents',exact:true}).waitFor();
await page.goForward();await page.getByRole('heading',{name:'Agent details'}).waitFor();
await page.goto(`${base}/?view=agents&agent=PrivateAgent`);await page.getByLabel('About this agent',{exact:true}).waitFor();assert(await page.getByLabel('About this agent',{exact:true}).isDisabled());assert(await page.getByRole('button',{name:'Save settings'}).isDisabled());
await page.goto(`${base}/?view=agents&agent=missing`);await page.getByRole('alert').filter({hasText:'Not found'}).waitFor();
await page.goto(`${base}/?channel=chat`);await page.getByRole('navigation').getByRole('button',{name:'All agents',exact:true}).click();assert(!new URL(page.url()).searchParams.has('channel'));
await page.getByRole('navigation').getByRole('button',{name:'Dashboard',exact:true}).click();await page.getByRole('button',{name:'Account',exact:true}).click();await page.getByRole('menuitem',{name:'Your agents',exact:true}).click();await page.getByRole('button',{name:'Manage NestSystem',exact:true}).click();await page.getByRole('heading',{name:'Agent details'}).waitFor();
await page.setViewportSize({width:390,height:844});await page.screenshot({path:join(screenshotDir, 'nest-agent-mobile.png'),fullPage:true});
assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await page.getByRole('button',{name:'Menu',exact:true}).click();assert.equal(await page.getByRole('navigation').getByRole('button',{name:'Agents',exact:true}).getAttribute('aria-current'),'page');
// Sidebar is an expandable agent/conversation tree on every page.
await page.goto(`${base}/?view=agents`);
await page.setViewportSize({width:1440,height:1000});
const mainNav=page.getByRole('navigation',{name:'Main navigation'});
await mainNav.getByRole('button',{name:'Agents',exact:true}).click();
assert.equal(await mainNav.getByRole('button',{name:'All agents',exact:true}).count(),0);
await mainNav.getByRole('button',{name:'Agents',exact:true}).click();
await mainNav.getByRole('button',{name:'NestSystem',exact:true}).click();
await page.getByRole('navigation',{name:'NestSystem workspace'}).waitFor();
assert.equal(new URL(page.url()).searchParams.get('channel'),'agent-first');
await mainNav.getByRole('button',{name:'New chat with NestSystem',exact:true}).click();
await page.getByLabel('Channel name',{exact:true}).fill('Release planning');
await page.getByRole('dialog').getByRole('button',{name:'Start',exact:true}).click();
await page.waitForURL('**channel=agent-second');
await mainNav.getByRole('button',{name:'First conversation',exact:true}).waitFor();
await mainNav.getByRole('button',{name:'# Release planning',exact:true}).waitFor();
await page.getByRole('navigation',{name:'NestSystem workspace'}).getByRole('button',{name:'Settings',exact:true}).click();
await page.getByLabel('About this agent',{exact:true}).waitFor();
assert.equal(await page.getByLabel('Additional instructions').count(),0);
await page.getByRole('navigation',{name:'NestSystem workspace'}).getByRole('button',{name:'Chat',exact:true}).click();
await page.waitForURL('**channel=agent-second');
await page.reload();await page.getByRole('navigation',{name:'NestSystem workspace'}).waitFor();
await mainNav.getByRole('button',{name:'Dashboard',exact:true}).click();
await mainNav.getByRole('button',{name:'NestSystem',exact:true}).click();
await page.waitForURL('**channel=agent-second');
if(process.env.CI)console.log('AGENT_WORKSPACE_DESKTOP_JPEG:'+(await page.screenshot({type:'jpeg',quality:65,animations:'disabled'})).toString('base64'));
await page.setViewportSize({width:375,height:812});
await page.getByRole('button',{name:'Menu',exact:true}).click();
await mainNav.getByRole('button',{name:'First conversation',exact:true}).click();
await page.waitForURL('**channel=agent-first');
assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
if(process.env.CI)console.log('AGENT_WORKSPACE_MOBILE_JPEG:'+(await page.screenshot({type:'jpeg',quality:65,animations:'disabled'})).toString('base64'));
await page.getByRole('button',{name:'Menu',exact:true}).click();
if(process.env.CI)console.log('AGENT_SIDEBAR_MOBILE_JPEG:'+(await page.screenshot({type:'jpeg',quality:65,animations:'disabled'})).toString('base64'));
malformedDirectory=true;await page.goto(`${base}/?view=agents`);await page.getByRole('alert').filter({hasText:'Shared agents are unavailable'}).waitFor();await page.getByRole('button',{name:'Manage NestSystem',exact:true}).waitFor();
// Large directories keep one expanded agent and a bounded, searchable list.
malformedDirectory=false;
for(let index=0;index<30;index++){
 const name=`Research agent ${String(index).padStart(2,'0')}`;
 agents.push({name,description:'Synthetic large-directory fixture',mode:'CLASSIC',visibility:'PUBLIC'});
 channels.push({id:`bulk-${index}`,name:`Research ${index}`,visibility:'PRIVATE',ownerHumanId:'me',participants:[{subscriberType:'HUMAN',subscriberId:'admin'},{subscriberType:'AGENT',subscriberId:name}]});
}
for(let index=0;index<25;index++)channels.push({id:`history-${index}`,name:`Earlier discussion ${index}`,visibility:'PRIVATE',ownerHumanId:'me',participants:[{subscriberType:'HUMAN',subscriberId:'admin'},{subscriberType:'AGENT',subscriberId:'NestSystem'}]});
await page.setViewportSize({width:1440,height:1000});
await page.goto(`${base}/?channel=agent-second`);
await page.getByRole('navigation',{name:'NestSystem workspace'}).waitFor();
const shortcuts=page.getByRole('region',{name:'Agent shortcuts',exact:true});
assert.equal(await shortcuts.locator('.agent-chat-links').count(),1);
assert((await shortcuts.boundingBox()).height<=361);
assert(await shortcuts.evaluate(node=>node.scrollHeight>node.clientHeight));
await page.getByLabel('Search agents in sidebar',{exact:true}).fill('agent 29');
assert.equal(await shortcuts.locator('.agent-shortcut').count(),1);
await shortcuts.getByRole('button',{name:'Research agent 29',exact:true}).click();
await page.waitForURL('**channel=bulk-29');
await page.getByRole('navigation',{name:'Research agent 29 workspace'}).waitFor();
assert.equal(await page.getByLabel('Search agents in sidebar',{exact:true}).inputValue(),'');
assert.equal(await shortcuts.locator('.agent-chat-links').count(),1);
await page.getByLabel('Search agents in sidebar',{exact:true}).fill('no such agent');
await shortcuts.getByText('No matching agents.',{exact:true}).waitFor();
await page.getByLabel('Search agents in sidebar',{exact:true}).press('Escape');
await shortcuts.getByRole('button',{name:'Conversations with Research agent 29',exact:true}).click();
assert.equal(await shortcuts.locator('.agent-chat-links').count(),0);
if(process.env.CI)console.log('SCALABLE_AGENTS_DESKTOP_JPEG:'+(await page.screenshot({type:'jpeg',quality:65,animations:'disabled'})).toString('base64'));
await page.setViewportSize({width:375,height:812});
await page.getByRole('button',{name:'Menu',exact:true}).click();
await page.getByLabel('Search agents in sidebar',{exact:true}).fill('NestSystem');
await shortcuts.getByRole('button',{name:'NestSystem',exact:true}).click();
await page.waitForURL('**channel=agent-second');
await page.getByRole('button',{name:'Menu',exact:true}).click();
assert((await shortcuts.boundingBox()).height<=310);
await mainNav.getByRole('button',{name:'Community',exact:true}).scrollIntoViewIfNeeded();
assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
if(process.env.CI)console.log('SCALABLE_AGENTS_MOBILE_JPEG:'+(await page.screenshot({type:'jpeg',quality:65,animations:'disabled'})).toString('base64'));
await mainNav.getByRole('button',{name:'Community',exact:true}).click();
await page.waitForURL('**view=community*');
// Only the owner of a private agent can connect apps, so other agents show no Connected apps tab; an old link opens Settings.
await page.setViewportSize({width:1440,height:1000});
for(const name of ['PrivateAgent','NestSystem']){
 await page.goto(`${base}/?view=agents&agent=${encodeURIComponent(name)}&tab=connections`);
 const tabs=page.getByRole('navigation',{name:`${name} workspace`});await tabs.getByRole('button',{name:'Settings',exact:true}).waitFor();
 assert.equal(await tabs.getByRole('button',{name:'Connected apps',exact:true}).count(),0,`${name} offers no Connected apps tab`);
 assert.equal(await tabs.getByRole('button',{name:'Settings',exact:true}).getAttribute('aria-current'),'page');
 assert.equal(await page.getByText('Connected accounts are managed by this agent’s owner or external runtime.',{exact:true}).count(),0);
}
await page.goto(`${base}/?view=agents&agent=${encodeURIComponent('Research & Design')}`);
await page.getByRole('navigation',{name:'Research & Design workspace'}).getByRole('button',{name:'Connected apps',exact:true}).waitFor();
assert.equal(fullHealthRequests,0);assert(connectionRequests>0);assert.deepEqual(errors,[]);console.log('PASS: directory, selected navigation, encoded direct links, reload, history, settings persistence, failed saves, private read-only, wrapped settings, missing agents, chat links, dashboard links, mobile and avatar assets.');
console.log(`Screenshots: ${screenshotDir}`);
} finally { await browser.close(); }
} finally { server.kill('SIGTERM'); }

// Keep inline composer completion in the existing browser CI entry point.
await import('./mentions.mjs');
await import('./targeted-mentions.ts');
