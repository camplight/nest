import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {BoardCard} from '@nest/schemas';
import {CardRemoveButton,CardRemoveMenu,deleteFor} from './CardRemove';

const noop=()=>{};
const del=async()=>{};
const menu=(props:Partial<Parameters<typeof CardRemoveMenu>[0]>={})=>renderToStaticMarkup(<CardRemoveMenu title="Launch plan" step="choose" busy={false} error=""
  onRemove={noop} onDelete={del} onAskDelete={noop} onCancel={noop} {...props}/>);

describe('CardRemoveButton',()=>{
  it('is one closed ✕ that opens a menu, named Remove chat, with no options on show',()=>{
    const html=renderToStaticMarkup(<CardRemoveButton title="Launch plan" channelId="c1" onRemove={noop} onDelete={del}/>);
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html).toContain('aria-label="Remove chat"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('canvas-card-remove');
    expect(html).not.toContain('canvas-card-remove-menu');
    expect(html).not.toContain('Delete chat');
  });
});

describe('CardRemoveMenu',()=>{
  it('is titled with the chat and offers Remove from canvas, then Delete chat in red, each with its hint',()=>{
    const html=menu();
    expect(html).toContain('Remove “Launch plan”');
    expect(html).toContain('aria-label="Remove from canvas"');
    expect(html).toContain('The chat stays and moves to Loose chats.');
    expect(html).toContain('aria-label="Delete chat"');
    expect(html).toContain('Deletes it for everyone.');
    expect(html.indexOf('Remove from canvas')).toBeLessThan(html.indexOf('Delete chat'));
    expect(html).toMatch(/class="[^"]*is-danger[^"]*"[^>]*aria-label="Delete chat"/);
    expect(html.match(/<button/g)?.length).toBe(2);
  });
  it('offers only Remove from canvas when the person may not delete the chat',()=>{
    const html=menu({onDelete:undefined});
    expect(html).toContain('aria-label="Remove from canvas"');
    expect(html).not.toContain('Delete chat');
    expect(html.match(/<button/g)?.length).toBe(1);
  });
  it('asks once more before deleting: a warning with Cancel and Delete, and nothing else',()=>{
    const html=menu({step:'confirm'});
    expect(html).toContain('Delete for everyone? Its messages and files can&#x27;t be recovered.');
    expect(html).toMatch(/>Cancel<\/button>/);
    expect(html).toMatch(/class="[^"]*is-danger[^"]*"[^>]*>Delete<\/button>/);
    expect(html).not.toContain('Remove from canvas');
    expect(html.match(/<button/g)?.length).toBe(2);
  });
  it('shows a failed delete in the menu, and disables both buttons while it runs',()=>{
    expect(menu({step:'confirm',error:'Not allowed'})).toMatch(/role="alert"[^>]*>Not allowed</);
    expect(menu({step:'confirm',busy:true}).match(/disabled=""/g)?.length).toBe(2);
  });
});

describe('deleteFor',()=>{
  const open={canvasId:'cv',channelId:'c1',x:0,y:0,w:280,version:0,placedBy:'h',placedAt:0,access:'open',title:'Launch',archived:false,projectId:null,participants:[]};
  it('lets only people who manage an open chat delete it',()=>{
    expect(deleteFor({...open,canManage:true} as BoardCard,del)).toBe(del);
    expect(deleteFor({...open,canManage:false} as BoardCard,del)).toBeUndefined();
    expect(deleteFor({...open,access:'locked',ownerLabel:'x'} as unknown as BoardCard,del)).toBeUndefined();
    expect(deleteFor({...open,canManage:true} as BoardCard,undefined)).toBeUndefined();
  });
});
