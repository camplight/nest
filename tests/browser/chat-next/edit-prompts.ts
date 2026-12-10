import assert from 'node:assert/strict';
import {runChatTest} from '../support/chat-harness';

const deadline=setTimeout(()=>{console.error('Edit prompt browser test exceeded two minutes');process.exit(1);},120_000);deadline.unref();
for(const mobile of [false,true]) await runChatTest(`edit prompts ${mobile?'mobile':'desktop'}`,async h=>{
 const {page}=h;
 console.log('edit: fixture ready');
 const source=await h.post('/api/messages',{id:crypto.randomUUID(),channelId:h.project.channelId,text:'Synthetic prompt: plan a launch'});
 assert.equal(source.status,201);
 console.log('edit: original posted');
 const original=await source.json();
 const agent=await h.emit('message.created',{text:'Synthetic first answer'});
 console.log('edit: agent posted');
 await page.goto(`${h.base}/?view=projects&project=${h.project.id}&tab=chat`);
 const composer=page.getByRole('textbox',{name:'Message',exact:true});
 console.log('edit: navigation complete');
 await composer.fill('Keep this unsent draft');
 const article=page.locator(`#message-${original.id}`);
 await article.waitFor();
 async function open(){
  if(mobile){if(!await article.getByRole('button',{name:'Edit and regenerate',exact:true}).isVisible())await article.locator('[data-slot="message-focus"]').tap();}else await article.hover();
  await article.getByRole('button',{name:'Edit and regenerate',exact:true}).click();
 }
 console.log('edit: opening editor');
 await open();
 console.log('edit: editor open');
 const editor=page.getByRole('textbox',{name:'Edit prompt text'});
 assert.equal(await editor.inputValue(),original.payload.text);
 console.log('edit: initial value checked');
 await editor.fill('Discard this revision');
 console.log('edit: first edit filled');
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 console.log('edit: cancelled');
 assert.equal(await composer.inputValue(),'Keep this unsent draft');
 await open();
 assert.equal(await editor.inputValue(),original.payload.text);
 console.log('edit: reopened');
 await editor.fill('Synthetic prompt: plan a launch for a two-person team');
 console.log('edit: second edit filled');
 if(process.env.CI){
  // Capture without Playwright's font/layout settling, which can stall a live thread.
  const cdp=await h.context.newCDPSession(page);
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
   const capture=await Promise.race([
    cdp.send('Page.captureScreenshot',{format:'jpeg',quality:70}),
    new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Editor capture timed out')),10000);}),
   ]);
   console.log(`EDIT_PROMPT_${mobile?'MOBILE':'DESKTOP'}_JPEG:`+capture.data);
  }catch(error){console.warn('Editor capture unavailable:',String(error));}
  finally{clearTimeout(timer);void cdp.detach();}
 }
 console.log('edit: submitting');
 const pending=page.waitForResponse(r=>r.url().endsWith('/api/messages')&&r.request().method()==='POST');
 await page.getByRole('button',{name:'Save and regenerate',exact:true}).click();
 const response=await pending;assert.equal(response.status(),201);
 const revised=await response.json();
 assert.equal(revised.payload.revisionOf,original.id);
 await page.locator(`#message-${revised.id}`).waitFor();
 assert.equal(await article.getByText(original.payload.text,{exact:true}).count(),1);
 assert.equal(await composer.inputValue(),'Keep this unsent draft');
 assert.equal(await page.locator(`#message-${agent.id}`).getByRole('button',{name:'Edit and regenerate',exact:true}).count(),0);
 await page.locator(`#message-${revised.id}`).getByRole('button',{name:'Revised prompt · view original'}).click();
 await page.locator(`#message-${original.id}.message-highlight`).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
},{viewport:mobile?{width:375,height:812}:{width:1280,height:900},hasTouch:mobile});

clearTimeout(deadline);
