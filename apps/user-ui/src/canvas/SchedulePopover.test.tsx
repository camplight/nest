import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {ScheduleView,TriggerView} from '@nest/schemas';
import {SchedulePopover,changedFields,scheduleDraft,type SchedulePopoverProps} from './SchedulePopover';

const props:SchedulePopoverProps={chat:{channelId:'c1',title:'Recap'},schedule:null,agents:['Pip'],pinned:[],timezone:'UTC',anchor:null,now:()=>0,
  onSave:async()=>true,onSaveWebhook:async()=>true,onClose:()=>{}};
const kinds=(html:string)=>[...html.matchAll(/<button type="button" class="pick txt[^"]*"[^>]*>([^<]*)</g)].map(m=>m[1]);
const appTrigger:TriggerView={id:'t9',channelId:'c1',agent:'Pip',prompt:'Triage it',label:'New commits',kind:'app',app:'github',triggerSlug:'GITHUB_COMMIT_EVENT',config:{},on:true,pausedReason:null,
  tokenHint:'',lastAt:null,createdBy:'me',createdAt:1,rotatedAt:1,updatedAt:1,version:0,canEdit:true,canManage:true};

const view=(over:Partial<ScheduleView>={}):ScheduleView=>({id:'s1',channelId:'c1',agent:'Pip',prompt:'Post the recap.',rule:{kind:'daily',time:'08:00'},timezone:'UTC',
  on:true,pausedReason:null,nextAt:null,createdBy:'me',createdAt:1,updatedAt:1,version:0,source:'canvas',setBy:'me',lastRun:null,chatTitle:'Recap',canEdit:true,canManage:true,...over});
const manage={onPause:async()=>{},onDelete:async()=>{}};

describe('SchedulePopover schedules',()=>{
  it('offers Pause and Delete for a repeating schedule, but no Pause for a one-off',()=>{
    const repeating=renderToStaticMarkup(<SchedulePopover {...props} schedule={view()} {...manage}/>);
    expect(repeating).toContain('>Pause<');
    expect(repeating).toContain('>Delete<');
    const once=renderToStaticMarkup(<SchedulePopover {...props} schedule={view({source:'once',rule:{kind:'once',day:0,time:'09:00'}})} {...manage}/>);
    expect(once).not.toContain('>Pause<');
    expect(once).not.toContain('>Resume<');
    expect(once).toContain('>Delete<');
  });
  const cron=view({source:'agent',setBy:'Pip',createdBy:'Pip',rule:{kind:'cron',expression:'*/7 9-17 * * 1-5',timezone:'UTC'},nextAt:Date.UTC(2026,10,16,9,7)});
  it('summarises an agent\'s cron as it is, with its own next run, until a rule is picked',()=>{
    const html=renderToStaticMarkup(<SchedulePopover {...props} now={()=>Date.UTC(2026,10,16,9,0)} schedule={cron} {...manage}/>);
    expect(html).toContain('<b>Cron */7 9-17 * * 1-5 · UTC</b>. Next run: Mon 09:07 (in 7 min). Pick a rule to replace it.');
    expect(html).not.toContain('Every Monday at 09:00');
    // Read only, it does not invite a pick.
    const readOnly=renderToStaticMarkup(<SchedulePopover {...props} now={()=>Date.UTC(2026,10,16,9,0)} schedule={{...cron,canEdit:false}} {...manage}/>);
    expect(readOnly).toContain('<b>Cron */7 9-17 * * 1-5 · UTC</b>. Next run: Mon 09:07 (in 7 min). If a run');
  });
  it('keeps the cron on a prompt-only save; a picked rule replaces it',()=>{
    const daily={kind:'daily' as const,time:'08:00'};
    expect(changedFields(scheduleDraft({agent:'Pip',prompt:'Post the recap!',rule:daily,keepRule:true}),cron)).toEqual({prompt:'Post the recap!'});
    expect(changedFields(scheduleDraft({agent:'Pip',prompt:'Post the recap.',rule:daily,keepRule:false}),cron)).toEqual({rule:daily});
    expect(changedFields(scheduleDraft({agent:'Pom',prompt:'Post the recap.',rule:daily,keepRule:false}),view())).toEqual({agent:'Pom'});
  });
});

describe('SchedulePopover kinds',()=>{
  it('offers App event after Webhook only when app events are available',()=>{
    const apps={appEvents:true,loadApps:async()=>[],loadTypes:async()=>[],onSaveApp:async()=>null};
    expect(kinds(renderToStaticMarkup(<SchedulePopover {...props} webhooks/>)).slice(-2)).toEqual(['Every few minutes','Webhook']);
    expect(kinds(renderToStaticMarkup(<SchedulePopover {...props} webhooks {...apps}/>)).slice(-2)).toEqual(['Webhook','App event']);
    expect(kinds(renderToStaticMarkup(<SchedulePopover {...props} webhooks {...apps} appEvents={false}/>))).not.toContain('App event');
  });
  it('shows an existing app event as one: its app and event, no URL and no Rotate URL',()=>{
    const html=renderToStaticMarkup(<SchedulePopover {...props} trigger={appTrigger} webhooks appEvents onRotate={async()=>{}}/>);
    expect(kinds(html)).toEqual(['App event']);
    expect(html).toContain('github · Commit event');
    expect(html).not.toContain('Rotate URL');
    expect(html).not.toContain('Webhook URL');
    expect(html).toContain('When the app event happens');
  });
});
