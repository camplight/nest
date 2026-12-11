import {describe,expect,it} from 'vitest';
import {formatDay,formatTime} from './format';

describe('formatTime',()=>{
 it('formats like a fresh Intl.DateTimeFormat for today, this year and earlier years',()=>{
  const now=new Date();
  const today=new Date(now.getFullYear(),now.getMonth(),now.getDate(),9,5,7).getTime();
  const sameYear=new Date(now.getFullYear(),now.getMonth()===0?1:0,3,14,0,0).getTime();
  const older=new Date(now.getFullYear()-2,5,1,8,30,0).getTime();
  const time={hour:'2-digit',minute:'2-digit',second:'2-digit'} as const;
  expect(formatTime(today)).toBe(new Intl.DateTimeFormat(undefined,time).format(today));
  expect(formatTime(sameYear)).toBe(new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short',...time}).format(sameYear));
  expect(formatTime(older)).toBe(new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short',year:'numeric',...time}).format(older));
  expect(formatTime(today)).toBe(formatTime(today));
  expect(formatTime(undefined)).toBe('');
 });

 it('formats day separators',()=>{
  const day=new Date(2026,11,6).getTime();
  expect(formatDay(day)).toBe(new Intl.DateTimeFormat(undefined,{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(day));
 });
});
