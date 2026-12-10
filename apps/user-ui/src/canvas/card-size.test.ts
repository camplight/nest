import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {CARD_MAX_H,CARD_MAX_W,CARD_MIN_H,CARD_MIN_W,cardBoxHeight,cardRowsFor,rowsThatFit,clampCardSize,resizedCard} from './card-size';
import {CARD_PLACE_HEIGHT} from './loose';
import {MAX_ROWS} from './rows';

describe('a resized chat card',()=>{
  it('stays 200 to 640 wide and 200 to 900 tall, in whole canvas units',()=>{
    expect([CARD_MIN_W,CARD_MAX_W,CARD_MIN_H,CARD_MAX_H]).toEqual([200,640,200,900]);
    expect(clampCardSize({w:100,h:5000})).toEqual({w:200,h:900});
    expect(clampCardSize({w:333.6,h:250.2})).toEqual({w:334,h:250});
  });
  it('follows the pointer at the canvas zoom from the size it had when pressed',()=>{
    expect(resizedCard({w:280,h:220},{x:60,y:100},.5)).toEqual({w:400,h:420});
    expect(resizedCard({w:280,h:220},{x:60,y:100},2)).toEqual({w:310,h:270});
    expect(resizedCard({w:280,h:220},{x:-500,y:-500},1)).toEqual({w:200,h:200});
  });
  it('shows more participant rows as it gets taller: one more for every 31 px past 240',()=>{
    expect(cardRowsFor(undefined)).toBe(MAX_ROWS);
    expect(cardRowsFor(null)).toBe(MAX_ROWS);
    expect(cardRowsFor(200)).toBe(MAX_ROWS);
    expect(cardRowsFor(240+31)).toBe(MAX_ROWS+1);
    expect(cardRowsFor(900)).toBe(MAX_ROWS+21);
  });
});

describe('the height the canvas uses for a card that is not on screen',()=>{
  it('is its saved size first, so a resized card off screen is not culled or overlapped by its old height',()=>{
    expect(cardBoxHeight({h:700},210)).toBe(700);
  });
  it('is the last measured height for an unsized card, else the placement default',()=>{
    expect(cardBoxHeight({h:null},210)).toBe(210);
    expect(cardBoxHeight({},undefined)).toBe(CARD_PLACE_HEIGHT);
  });
});

describe('the participant rows that fit in a sized card',()=>{
  it('shows every row when they all fit (24 px rows, 7 px gaps)',()=>{
    expect(rowsThatFit(117,4)).toBe(4);
  });
  it('keeps one row of room for "+N more" when some are left out, so it is never clipped',()=>{
    expect(rowsThatFit(116,4)).toBe(2);
    expect(rowsThatFit(300,20)).toBe(8);
  });
  it('always shows at least one row',()=>{
    expect(rowsThatFit(10,5)).toBe(1);
  });
});

describe('a sized card in CSS',()=>{
  const css=readFileSync(new URL('./canvas.css',import.meta.url),'utf8');
  it('clips to its saved height, so nothing spills past its border at the smallest size',()=>{
    expect(css).toMatch(/\.canvas-card\[data-sized="true"\] \{[^}]*overflow: clip;/);
  });
});
