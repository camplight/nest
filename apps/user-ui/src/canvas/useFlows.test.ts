import {describe,expect,it} from 'vitest';
import {nextSchedules} from './useFlows';
import type {ScheduleList} from './flows-api';

const list=(n:number):ScheduleList=>({schedules:Array.from({length:n},(_,i)=>({id:`s${i}`}) as unknown as ScheduleList['schedules'][number]),agentMade:[],triggers:[]});

describe('the schedule list from one overview poll',()=>{
  it('keeps the list it shows when the poll could not read schedules',()=>{
    const shown=list(2);
    expect(nextSchedules(shown,null)).toBe(shown);
  });
  it('keeps the same object when nothing changed, so the canvas does not re-render',()=>{
    const shown=list(1);
    expect(nextSchedules(shown,list(1))).toBe(shown);
  });
  it('takes a changed list, filling triggers an older server leaves out',()=>{
    const next=nextSchedules(list(1),{...list(2),triggers:undefined} as unknown as ScheduleList);
    expect(next.schedules).toHaveLength(2);
    expect(next.triggers).toEqual([]);
  });
});
