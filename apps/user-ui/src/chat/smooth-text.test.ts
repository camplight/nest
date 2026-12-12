import {describe,expect,it} from 'vitest';
import {nextDrainMs,revealFrom,revealStep,snapToWord,SMOOTH_MAX_DRAIN_MS,SMOOTH_MIN_DRAIN_MS} from './smooth-text';

describe('revealStep',()=>{
 it('reveals a chunk over the drain window and keeps the leftover time',()=>{
  // 100 characters over 250 ms is 2.5 ms each: one 16 ms frame shows 6 and carries 1 ms.
  expect(revealStep(0,100,16,250)).toEqual({length:6,carryMs:1});
  let length=0,carry=0,elapsed=0;
  while(length<100){const step=revealStep(length,100,16+carry,250);length=step.length;carry=step.carryMs;elapsed+=16;}
  // It eases out: the last characters go at the 5 ms floor, so a lone chunk takes under twice the window.
  expect(elapsed).toBeGreaterThan(250);
  expect(elapsed).toBeLessThan(500);
 });

 it('never goes slower than one character per 5 ms, and stops at the target',()=>{
  expect(revealStep(0,3,10,250).length).toBe(2);
  expect(revealStep(0,3,1000,250)).toEqual({length:3,carryMs:0});
  expect(revealStep(5,5,16,250)).toEqual({length:5,carryMs:0});
 });
});

describe('snapToWord',()=>{
 it('finishes the word it cuts into',()=>{
  expect(snapToWord('Hello **bold** world',9)).toBe(14);
  expect(snapToWord('Hello world',3)).toBe(5);
  expect(snapToWord('Hello world',6)).toBe(11);
  expect(snapToWord('Hello world',5)).toBe(5);
 });

 it('does not wait on a very long word, but keeps surrogate pairs whole',()=>{
  const long='x'.repeat(40);
  expect(snapToWord(long+' end',10)).toBe(10);
  const emoji='a'.repeat(9)+'😀'+'b'.repeat(40);
  expect(snapToWord(emoji,10)).toBe(11);
 });
});

describe('nextDrainMs',()=>{
 it('follows the send interval within bounds and ignores pauses',()=>{
  expect(nextDrainMs(250,120)).toBeCloseTo(211);
  expect(nextDrainMs(150,20)).toBe(SMOOTH_MIN_DRAIN_MS);
  expect(nextDrainMs(600,1900)).toBe(SMOOTH_MAX_DRAIN_MS);
  expect(nextDrainMs(250,5000)).toBe(250);
 });
});

describe('revealFrom',()=>{
 it('continues a growing draft from what is shown',()=>{
  expect(revealFrom('Hello',"Hello world",true)).toBe(5);
 });

 it('rewinds a rewritten draft tail to the last shared word',()=>{
  expect(revealFrom('Look: ```json',"Look: _preparing…_",true)).toBe(6);
 });

 it('finishes a stored reply smoothly only when it plainly continues the draft',()=>{
  expect(revealFrom('Hello','Hello world.',false)).toBe(5);
  expect(revealFrom('Hello _preparing…_','Hello ```json-render\n{}\n```',false)).toBe(27);
  expect(revealFrom('Hello','Hello <orgops-secret-input/>',false)).toBe(28);
 });
});
