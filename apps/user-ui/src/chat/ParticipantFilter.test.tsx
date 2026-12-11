import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ParticipantFilterButton,ParticipantFilterLine,ParticipantFilterMenu} from './ParticipantFilter';

const people=[{type:'HUMAN' as const,name:'ada'},{type:'AGENT' as const,name:'Pip'},{type:'HUMAN' as const,name:'bo'}];

describe('ParticipantFilterButton',()=>{
  it('is one header icon button named Filter messages, closed, with no options on show',()=>{
    const html=renderToStaticMarkup(<ParticipantFilterButton participants={people} selected={null} onSelect={()=>{}}/>);
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html).toContain('aria-label="Filter messages"');
    expect(html).toContain('title="Filter messages"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('canvas-chat-icon');
    expect(html).not.toContain('Show messages from');
    expect(html).not.toContain('data-active');
  });
  it('is in its active state while one participant is chosen',()=>{
    const html=renderToStaticMarkup(<ParticipantFilterButton participants={people} selected={people[1]!} onSelect={()=>{}}/>);
    expect(html).toContain('data-active="true"');
  });
});

describe('ParticipantFilterMenu',()=>{
  it('is titled Show messages from and lists Everyone first, then a row per participant',()=>{
    const html=renderToStaticMarkup(<ParticipantFilterMenu participants={people} selected={null} onSelect={()=>{}}/>);
    expect(html).toContain('Show messages from');
    expect(html.indexOf('Everyone')).toBeLessThan(html.indexOf('ada'));
    expect(html.match(/<button/g)?.length).toBe(4);
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Everyone/s);
  });
  it('marks the chosen participant, not Everyone',()=>{
    const html=renderToStaticMarkup(<ParticipantFilterMenu participants={people} selected={people[1]!} onSelect={()=>{}}/>);
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Pip/s);
  });
  it('disables the row of a participant with nothing loaded',()=>{
    const html=renderToStaticMarkup(<ParticipantFilterMenu participants={people} selected={null} hasLines={who=>who.name!=='bo'} onSelect={()=>{}}/>);
    expect(html.match(/disabled=""/g)?.length).toBe(1);
    expect(html).toMatch(/disabled=""[^>]*>(?:(?!<\/button>).)*bo/s);
  });
});

describe('ParticipantFilterLine',()=>{
  it('says whose messages show, with Show everyone to clear it',()=>{
    const html=renderToStaticMarkup(<ParticipantFilterLine selected={people[1]!} onClear={()=>{}}/>);
    expect(html).toContain('Only Pip');
    expect(html).toMatch(/<button[^>]*>Show everyone<\/button>/);
    expect(html).toContain('role="status"');
  });
  it('is gone when everyone shows',()=>{
    expect(renderToStaticMarkup(<ParticipantFilterLine selected={null} onClear={()=>{}}/>)).toBe('');
  });
});
