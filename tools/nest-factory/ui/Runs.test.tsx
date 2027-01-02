import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {Runs} from './Runs';
import type {Run,State} from './contract';

const child:Run = {
  source:'local',kind:'review',stage:'end',version:'1',startedAt:'2026-01-03T08:30:00Z',
  id:'capture-2',sourceTitle:'Local',workflow:'preview',title:'Preview',trigger:'automatic',
  status:'completed',revision:'r1',steps:[],history:[],panels:[{
    type:'media',title:'Comparison',value:[
      {name:'original.png',title:'Original'},{name:'updated.png',title:'Updated'},
      {name:'recording.webm',title:'Recording'},{name:'../private.png',title:'Unexpected'},
    ],
  }],
};
const parent = {...child,id:'initial',trigger:'schedule',childId:child.id,panels:[]};
const state:State = {
  project:{id:'qa',roles:[],title:'QA',notice:''},runs:[parent,child],reports:[],connections:[],catalog:[],
  revision:'r1',definition:{schemaVersion:2,project:'qa',workflows:[]},repo:'',dispatch:[],
  engine:{online:true,agents:[],nextFireAt:null},
};
const noop = ()=>{};
const view = (id:string,compact:boolean)=>renderToStaticMarkup(
  <Runs state={state} id={id} openRun={noop} control={noop} showReport={noop} disabled={false} compact={compact}/>
);

describe('run evidence',()=>{
  for (const compact of [false,true]) it('shows owner, executor and pending handoff in '+(compact?'a panel':'the editor'),()=>{
    const run:Run={...child,status:'running',assignee:'Conductor',pendingAgent:'Inspector',steps:[
      {id:'build',agent:'worker',title:'Build',assignee:'Builder',executedBy:'Builder',approval:false,status:'completed',panels:[]},
      {id:'end',agent:'rules',title:'Check',assignee:'Inspector',approval:false,status:'queued',panels:[]},
    ]};
    const markup=renderToStaticMarkup(<Runs state={{...state,runs:[run]}} openRun={noop}
      control={noop} showReport={noop} disabled={false} compact={compact}/>);
    expect(markup).toContain('Run agent · Conductor');
    expect(markup).toContain('Handled by Builder');
    expect(markup).toContain('Waiting for Inspector');
    expect(markup).toContain('worker');
  });

  for (const compact of [false,true]) it('shows linked automatic work and safe evidence in '+(compact?'a panel':'the editor'),()=>{
    expect(view(parent.id,compact)).toContain('View automatic run');
    const markup=view(child.id,compact);
    expect(markup).toContain('Automatic');
    expect(markup).toContain('src="/api/factory/media/capture-2/original.png"');
    expect(markup).toContain('src="/api/factory/media/capture-2/updated.png"');
    expect(markup).toContain('src="/api/factory/media/capture-2/recording.webm"');
    expect(markup).not.toMatch(/private\.png|Approve and continue|Retry step/);
  });
});
