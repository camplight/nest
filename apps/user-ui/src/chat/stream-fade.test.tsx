import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {addSegment,type StreamSegment} from './smooth-text';
import {segmentPieces,STREAM_FADE_CLASS} from './stream-fade';
import {MarkdownText} from './ui/MarkdownText';

const FADE=`class="${STREAM_FADE_CLASS}"`;

describe('addSegment',()=>{
 it('adds a step for growth, drops steps past a rewind and ignores no change',()=>{
  let segments=addSegment([],5,1);
  segments=addSegment(segments,11,2);
  expect(segments).toEqual([{start:0,end:5,at:1},{start:5,end:11,at:2}]);
  expect(addSegment(segments,11,3)).toEqual(segments);
  expect(addSegment(segments,8,4)).toEqual([{start:0,end:5,at:1},{start:5,end:8,at:4}]);
 });
});

describe('segmentPieces',()=>{
 it('splits plain text by step and leaves uncovered text bare',()=>{
  const segments:StreamSegment[]=[{start:0,end:6,at:0},{start:6,end:11,at:0}];
  expect(segmentPieces('Hello world!',segments).map(piece=>[piece.text,Boolean(piece.segment)]))
   .toEqual([['Hello ',true],['world',true],['!',false]]);
 });
});

describe('MarkdownText with reveal segments',()=>{
 it('fades only the newest step and keeps the Markdown intact',()=>{
  const now=performance.now();
  const text='Hello **bold** world';
  const html=renderToStaticMarkup(<MarkdownText text={text} segments={[{start:0,end:15,at:now-1000},{start:15,end:text.length,at:now}]}/>);
  expect(html).toContain('<strong><span>bold</span></strong>');
  expect(html).toContain(`<span ${FADE}>world</span>`);
  expect(html.match(/animate-in/g)).toHaveLength(1);
 });

 it('splits a text node at a step boundary inside it',()=>{
  const now=performance.now();
  const html=renderToStaticMarkup(<MarkdownText text="one two three" segments={[{start:0,end:8,at:now-1000},{start:8,end:13,at:now}]}/>);
  expect(html).toContain(`<p class="my-2 first:mt-0 last:mb-0"><span>one two </span><span ${FADE}>three</span></p>`);
 });

 it('renders plainly without segments',()=>{
  expect(renderToStaticMarkup(<MarkdownText text="one two"/>)).toContain('<p class="my-2 first:mt-0 last:mb-0">one two</p>');
 });
});
