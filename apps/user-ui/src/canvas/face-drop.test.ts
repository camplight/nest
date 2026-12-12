import {describe,expect,it} from 'vitest';
import type {BoardCard} from '@nest/schemas';
import {cardTitle} from './Card';
import {faceDropAction,faceLabel,faceRelease} from './face-drop';

const card=(channelId:string,title:string)=>({channelId,title,access:'open'}) as unknown as BoardCard;

describe('faceDropAction (a face released on the canvas)',()=>{
  it('keeps the agent on its own chat',()=>{ expect(faceDropAction('a',{kind:'own'})).toEqual({kind:'keep'}); });
  it('invites it to another chat',()=>{ expect(faceDropAction('a',{kind:'card',channelId:'b'})).toEqual({kind:'invite',channelId:'b'}); });
  it('removes it on empty canvas',()=>{ expect(faceDropAction('a',{kind:'empty'})).toEqual({kind:'remove'}); });
  it('does nothing over chrome',()=>{ expect(faceDropAction('a',{kind:'chrome'})).toEqual({kind:'keep'}); });
  it('does nothing when a card release names the dragged chat itself',()=>{ expect(faceDropAction('a',{kind:'card',channelId:'a'})).toEqual({kind:'keep'}); });
});

describe('faceLabel (the ghost\'s caption, the mock\'s dndLabel for a part)',()=>{
  const a=card('a','Refunds'),b=card('b','Billing');
  it('says it stays over its own chat',()=>{ expect(faceLabel('Moss',a,{kind:'own'},undefined)).toBe('Keep Moss here'); });
  it('offers the invite over another chat, by its title',()=>{ expect(faceLabel('Moss',a,{kind:'card',channelId:'b'},b)).toBe(`Also invite Moss to "${cardTitle(b)}"`); });
  it('offers the removal over empty canvas',()=>{
    expect(faceLabel('Moss',a,{kind:'empty'},undefined)).toBe('Remove Moss from "Refunds"');
    expect(faceLabel('Moss',undefined,{kind:'empty'},undefined)).toBe('Remove Moss');
  });
  it('shows no caption over chrome',()=>{ expect(faceLabel('Moss',a,{kind:'chrome'},undefined)).toBe(''); });
});

describe('faceRelease (what a dragged face is over)',()=>{
  type Fake={cls:string[];attrs?:Record<string,string>;parent?:Fake};
  const matches=(f:Fake,selector:string)=>selector.split(',').map(s=>s.trim()).some(s=>s.startsWith('.')?f.cls.includes(s.slice(1)):s.startsWith('[')?Boolean(f.attrs?.[s.slice(1,-1).split('=')[0]]):f.cls.includes(`tag:${s}`));
  const el=(f:Fake):Element=>({
    closest:(selector:string)=>{let at:Fake|undefined=f;while(at){if(matches(at,selector))return el(at);at=at.parent;}return null;},
    getAttribute:(name:string)=>f.attrs?.[name]??null,
    __fake:f,
  }) as unknown as Element;
  const surfaceFake:Fake={cls:['canvas-surface']};
  const surface={contains:(other:Element)=>{let at:Fake|undefined=(other as unknown as {__fake:Fake}).__fake;while(at){if(at===surfaceFake)return true;at=at.parent;}return false;}} as unknown as Element;
  const world:Fake={cls:['canvas-world'],parent:surfaceFake};
  const cardEl=(id:string):Fake=>({cls:['canvas-card'],attrs:{'data-channel-id':id},parent:world});

  it('is own over the dragged chat, and another card over any other, open or not',()=>{
    expect(faceRelease(el(cardEl('a')),surface,'a',false)).toEqual({kind:'own'});
    expect(faceRelease(el(cardEl('b')),surface,'a',false)).toEqual({kind:'card',channelId:'b'});
  });
  it('is empty over the surface background, but own when still next to the dragged chat',()=>{
    expect(faceRelease(el(world),surface,'a',true)).toEqual({kind:'empty'});
    expect(faceRelease(el(world),surface,'a',false)).toEqual({kind:'own'});
  });
  it('is chrome outside the surface, or when nothing is there',()=>{
    expect(faceRelease(el({cls:['dock']}),surface,'a',true)).toEqual({kind:'chrome'});
    expect(faceRelease(null,surface,'a',true)).toEqual({kind:'chrome'});
  });
});
