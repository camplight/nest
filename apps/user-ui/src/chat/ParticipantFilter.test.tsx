import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ParticipantFilter} from './ParticipantFilter';

const people=[{type:'HUMAN' as const,name:'ada'},{type:'AGENT' as const,name:'Pip'},{type:'HUMAN' as const,name:'bo'}];

describe('ParticipantFilter',()=>{
  it('lists Everyone first, on, then a chip per participant',()=>{
    const html=renderToStaticMarkup(<ParticipantFilter participants={people} selected={null} onSelect={()=>{}}/>);
    expect(html.indexOf('Everyone')).toBeLessThan(html.indexOf('ada'));
    expect(html.match(/<button/g)?.length).toBe(4);
    expect(html.match(/is-on/g)?.length).toBe(1);
    expect(html).toContain('aria-pressed="true"');
  });
  it('marks the chosen participant, not Everyone',()=>{
    const html=renderToStaticMarkup(<ParticipantFilter participants={people} selected={people[1]!} onSelect={()=>{}}/>);
    expect(html.match(/is-on/g)?.length).toBe(1);
    expect(html).toMatch(/is-text"[^>]*aria-pressed="false"/);
  });
  it('disables the chip of a participant with nothing loaded',()=>{
    const html=renderToStaticMarkup(<ParticipantFilter participants={people} selected={null} hasLines={who=>who.name!=='bo'} onSelect={()=>{}}/>);
    expect(html.match(/disabled=""/g)?.length).toBe(1);
    expect(html).toMatch(/disabled=""[^>]*>[^]*bo/);
  });
});
