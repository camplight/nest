import {it, expect, vi} from 'vitest';
import {createCodexOutput, bridgeTurnSucceeded} from './nestsystem-bridge.mjs';
import {spawnSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

it.each(['directory', 'file'])('starts the bridge through a native %s symlink instead of silently succeeding', kind => {
  const root=mkdtempSync(join(tmpdir(),'nest-bridge-entry-'));
  try {
    const release=join(root,'release'); mkdirSync(release);
    const script=join(release,'bridge.mjs');
    copyFileSync(new URL('./nestsystem-bridge.mjs',import.meta.url),script);
    const link=join(root,kind==='directory'?'app':'bridge.mjs');
    symlinkSync(kind==='directory'?release:script,link);
    const entry=kind==='directory'?join(link,'bridge.mjs'):link;
    // No message, credentials or model calls: real execution must reject input.
    const result=spawnSync(process.execPath,[entry],{env:{},encoding:'utf8',timeout:5000});
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Missing Nest session or message');
    expect(result.stdout).toBe('');
  } finally { rmSync(root,{recursive:true,force:true}); }
});

const line = event => JSON.stringify(event)+'\n';
const message = (id,text) => ({type:'item.completed',item:{id,type:'agent_message',text}});

it('publishes interim assistant text before the process closes and returns the final reply once', async()=>{
  const updates=[];
  const output=createCodexOutput({publishProgress:async item=>{updates.push(item);}});
  const input=line({type:'thread.started',thread_id:'saved-thread'})+line(message('update','Waiting for the release checks.'));
  output.write(input.slice(0,17));output.write(input.slice(17));
  output.write(line({type:'item.started',item:{id:'tool',type:'command_execution',command:'private tool arguments'}}));
  await vi.waitFor(()=>expect(updates).toEqual([{id:'update',text:'Waiting for the release checks.'}]));
  output.write(line({type:'item.completed',item:{id:'tool',type:'command_execution',aggregated_output:'private tool output'}}));
  output.write(line(message('final','Release checks passed.')));
  output.write(JSON.stringify({type:'turn.completed'}));
  expect(await output.finish()).toEqual({threadId:'saved-thread',finalText:'Release checks passed.',failure:false,completed:true});
  expect(updates).toHaveLength(1);
});

it('ignores malformed lines, reasoning, tool results and repeated item completions',async()=>{
  const updates=[];
  const output=createCodexOutput({publishProgress:async item=>{updates.push(item);}});
  output.write('not json\nnull\n');
  output.write(line({type:'item.completed',item:{id:'reasoning',type:'reasoning',text:'private reasoning'}}));
  output.write(line(message('update','I am checking the result.')));
  output.write(line(message('update','I am checking the result.')));
  output.write(line(message('final','Finished.')));
  output.write(line(message('update','I am checking the result.')));
  expect((await output.finish()).finalText).toBe('Finished.');
  expect(updates).toEqual([{id:'update',text:'I am checking the result.'}]);
});

it('does not let progress transport failure lose the final reply or expose the underlying error',async()=>{
  const error=vi.fn(),publish=vi.fn(async()=>{throw Error('private credential/response');});
  const output=createCodexOutput({publishProgress:publish,onProgressError:error});
  for(const event of [message('a','Starting.'),message('b','Still working.'),message('c','Finished.')])output.write(line(event));
  expect(await output.finish()).toMatchObject({failure:false,finalText:'Finished.'});
  expect(publish).toHaveBeenCalledTimes(1);expect(error).toHaveBeenCalledExactlyOnceWith();
});

it('retains failed-turn semantics instead of turning a partial update into a successful reply',async()=>{
  const updates=[];
  const output=createCodexOutput({publishProgress:async item=>{updates.push(item);}});
  output.write(line(message('a','Working.'))+line({type:'turn.failed',error:{message:'private diagnostics'}}));
  expect(await output.finish()).toMatchObject({failure:true});
  expect(updates).toEqual([]);
});

const batch = sources => JSON.stringify({type:'orgops.pending.events',events:sources.map(source=>({type:'message.created',source}))});
const agentEvent = (text='Standing by.') => ({id:'evt-1',channelId:'room',type:'message.created',source:'agent:Peer',payload:{text}});
const humanEvent = (text='Need an update.') => ({id:'evt-2',channelId:'room',type:'message.created',source:'human:test',payload:{text}});

it('accepts a completed silent agent update without publishing a message', async()=>{
  const publish=vi.fn();
  const output=createCodexOutput({publishProgress:publish});
  output.write(line({type:'thread.started',thread_id:'thread'})+line(message('silent',''))+line({type:'turn.completed'}));
  const result=await output.finish();
  expect(bridgeTurnSucceeded({code:0,result,threadId:result.threadId,message:batch(['agent:Peer'])})).toBe(true);
  expect(bridgeTurnSucceeded({code:0,result,threadId:result.threadId,message:'Standing by.',triggerEvent:agentEvent('Standing by.')})).toBe(true);
  expect(bridgeTurnSucceeded({code:0,result,threadId:result.threadId,message:'{"status":"ok"}',triggerEvent:agentEvent('{"status":"ok"}')})).toBe(true);
  expect(bridgeTurnSucceeded({code:0,result,threadId:result.threadId,message:'Large agent update',triggerEvent:{id:'evt-3',channelId:'room',type:'message.created',source:'agent:Peer',payload:null,payloadTruncated:true}})).toBe(true);
  expect(result.finalText).toBe('');expect(publish).not.toHaveBeenCalled();
});
it.each([
  ['human',batch(['human:test']),undefined,0,false,true],
  ['mixed',batch(['agent:Peer','human:test']),undefined,0,false,true],
  ['mixed with agent trigger',batch(['human:test','agent:Peer']),agentEvent(),0,false,true],
  ['empty batch',batch([]),undefined,0,false,true],
  ['system',batch(['system:runner']),undefined,0,false,true],
  ['malformed','bad json',undefined,0,false,true],
  ['plain human message','Need an update.',humanEvent('Need an update.'),0,false,true],
  ['plain system message','Notice',{id:'evt-s',channelId:'room',type:'message.created',source:'system:runner',payload:{text:'Notice'}},0,false,true],
  ['spoofed human batch text',batch(['agent:Peer']),humanEvent(batch(['agent:Peer'])),0,false,true],
  ['lookup unavailable',batch(['agent:Peer']),null,0,false,true],
  ['plain lookup unavailable','Standing by.',null,0,false,true],
  ['mismatched plain text','Different text',agentEvent('Standing by.'),0,false,true],
  ['non-message agent event','Standing by.',{id:'evt-t',channelId:'room',type:'tool.executed',source:'agent:Peer',payload:{text:'Standing by.'}},0,false,true],
  ['failed turn',batch(['agent:Peer']),undefined,0,true,true],
  ['exit error',batch(['agent:Peer']),undefined,1,false,true],
  ['incomplete turn',batch(['agent:Peer']),undefined,0,false,false],
])('rejects empty output for %s',(_label,message,triggerEvent,code,failure,completed)=>{
  expect(bridgeTurnSucceeded({code,result:{finalText:'',failure,completed},threadId:'thread',message,triggerEvent})).toBe(false);
});
it('keeps ordinary human replies successful',()=>{
  expect(bridgeTurnSucceeded({code:0,result:{finalText:'Done',failure:false,completed:true},threadId:'thread',message:batch(['human:test'])})).toBe(true);
});
