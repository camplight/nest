import {describe,expect,it} from 'vitest';
import {panelEntry,panelRun,panelReports} from './panel';
import {automaticFailures,scheduledFailures} from '../schedules';
import type {Report,Run,Workflow} from './contract';

describe('native canvas tool panels',()=>{
  it('tracks automatic failures by role, source and issue until a newer run for that issue succeeds',()=>{
    const failed = {id:'x',workflow:'fix',kind:'draft',status:'failed',source:'live',trigger:'automatic',input:{id:'3'}} as Run;
    const newer = {...failed,id:'y',workflow:'other',trigger:'manual',status:'completed'} as Run;
    for(const run of [{...newer,source:'local'},{...newer,kind:'audit'},{...newer,input:{id:'4',title:'other'}}]) {
      expect(automaticFailures([run,failed])).toEqual([failed]);
      expect(panelRun([run,failed],'draft')).toBe(failed);
    }
    for(const status of ['running','waiting','cancelled','failed','completed'] as const) {
      expect(automaticFailures([{...newer,status},failed])).toEqual(status==='completed'?[]:[failed]);
    }
    const latest = {...failed,id:'z'};
    expect(automaticFailures([latest,failed])).toEqual([latest]);
    expect(automaticFailures([latest,newer,failed])).toEqual([latest]);
    expect(panelRun([latest,{...newer,status:'waiting'},failed],'draft')?.id).toBe('y');
  });
  it('only a completed check supersedes the last scheduled failure',()=>{
    const failed = {workflow:'weekly',trigger:'schedule',source:'live',status:'failed'};
    const flows = [{id:'weekly',kind:'audit',schedule:{enabled:true,source:'live'}}];
    for (const status of ['running','waiting','cancelled','failed','completed']) {
      const manual = {...failed,trigger:'manual',status};
      expect(scheduledFailures([manual,failed], flows)).toEqual(status==='completed' ? [] : [failed]);
    }
    expect(scheduledFailures([failed,failed], flows)).toEqual([failed]);
  });
  it('only accepts known panels and role identifiers, without any command or approval from a URL',()=>{
    for (const [kind,view] of [['source','Canvas'],['record','Canvas'],['review','Runs'],['inbox','Reports']]) {
      expect(panelEntry('?panel='+kind+'&role=inspect&approve=1&runId=old&url=test')).toEqual({kind,role:'inspect',view});
    }
    for (const input of ['', '?role=x', '?panel=source', '?panel=review&role=../x','?panel=delete&role=x']) {
      expect(panelEntry(input)).toBeUndefined();
    }
  });
  it('prefers a waiting review for this role, leaving selected history fixed during refresh',()=>{
    const runs = [
      {id:'a',kind:'read',status:'waiting'},
      {id:'b',kind:'inspect',status:'completed'},
      {id:'c',kind:'inspect',status:'waiting'},
    ] as Run[];
    expect(panelRun(runs,'inspect')?.id).toBe('c');
    expect(panelRun(runs,'other')).toBeUndefined();
    expect(panelRun(runs,'inspect','b')?.id).toBe('b');
    expect(panelRun(runs,'inspect','removed')).toBeUndefined();
  });
  it('keeps reports scoped to their source role, including empty digests and priority exceptions',()=>{
    const digest = {id:'a',kind:'audit',workflow:'weekly',status:'completed',trigger:'schedule',source:'local'} as Run;
    const runs=[{...digest,id:'b',kind:'read'},{...digest,id:'c',workflow:'monthly'},digest];
    const records:Report[] = runs.map(({id})=>({
      id,title:id,source:'local',sourceTitle:'Local',startedAt:'2026-12-01',records:[],skipped:[],
      current:true,dispatchable:id==='b',attention:id==='a'?1:0,
    }));
    expect(panelReports(records,runs,'audit').map(r=>r.id)).toEqual(['a','c']);
    expect(panelReports(records,runs,'read').map(r=>r.id)).toEqual(['b']);
    expect(panelReports(records,runs,'unknown')).toEqual([]);
    const flows=[{id:'weekly',kind:'audit',schedule:{enabled:true,source:'local'}}] as Workflow[];
    runs[2].status='failed';
    expect(panelRun(runs,'audit',undefined,flows)?.id).toBe('a');
    expect(panelRun(runs,'audit','c',flows)?.id).toBe('c');
    runs.unshift({...digest,id:'d',source:'remote',status:'completed'});
    expect(panelRun(runs,'audit',undefined,flows)?.id).toBe('a');
    flows[0].schedule!.enabled=false;
    expect(panelRun(runs,'audit',undefined,flows)?.id).toBe('d');
  });
});
