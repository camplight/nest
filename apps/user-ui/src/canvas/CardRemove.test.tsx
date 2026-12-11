import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {BoardCard} from '@nest/schemas';
import {CardRemoveButton,CardRemoveDialog,deleteFor} from './CardRemove';

const noop=()=>{};
const del=async()=>{};
const dialog=(props:Partial<Parameters<typeof CardRemoveDialog>[0]>={})=>renderToStaticMarkup(<CardRemoveDialog title="Launch plan" step="choose" busy={false} error=""
  onRemove={noop} onDelete={del} onAskDelete={noop} onBack={noop} onCancel={noop} {...props}/>);

describe('CardRemoveButton',()=>{
  it('is one closed ✕ that opens a dialog, named Remove chat, with no dialog on show',()=>{
    const html=renderToStaticMarkup(<CardRemoveButton title="Launch plan" channelId="c1" onRemove={noop} onDelete={del}/>);
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html).toContain('aria-label="Remove chat"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="dialog"');
  });
});

describe('CardRemoveDialog',()=>{
  it('is the app\'s modal dialog, over a backdrop, labelled by its title',()=>{
    const html=dialog();
    expect(html).toMatch(/^<div class="dialog-backdrop card-remove-backdrop" role="presentation">/);
    expect(html).toMatch(/<section[^>]*class="conversation-dialog card-remove-dialog"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="([^"]+)"/);
    const labelledBy=html.match(/aria-labelledby="([^"]+)"/)![1];
    expect(html).toContain(`<h2 id="${labelledBy}">Remove “Launch plan”?</h2>`);
  });
  it('offers Remove from canvas, then Delete chat in red, each with its hint, and Cancel',()=>{
    const html=dialog();
    expect(html).toContain('aria-label="Remove from canvas"');
    expect(html).toContain('The chat stays and moves to Loose chats.');
    expect(html).toContain('aria-label="Delete chat"');
    expect(html).toContain('Deletes it for everyone, with its messages and files. This can&#x27;t be undone.');
    expect(html.indexOf('Remove from canvas')).toBeLessThan(html.indexOf('Delete chat'));
    expect(html).toMatch(/class="[^"]*is-danger[^"]*"[^>]*aria-label="Delete chat"/);
    expect(html).toMatch(/>Cancel<\/button>/);
    expect(html.match(/<button/g)?.length).toBe(3);
  });
  it('offers only Remove from canvas and Cancel when the person may not delete the chat',()=>{
    const html=dialog({onDelete:undefined});
    expect(html).toContain('aria-label="Remove from canvas"');
    expect(html).not.toContain('Delete chat');
    expect(html.match(/<button/g)?.length).toBe(2);
  });
  it('asks once more before deleting: the warning, Back and a red Delete, and nothing else',()=>{
    const html=dialog({step:'confirm'});
    expect(html).toContain('Delete “Launch plan”?');
    expect(html).toContain('It&#x27;s deleted for everyone, with its messages and files. This can&#x27;t be undone.');
    expect(html).toMatch(/>Back<\/button>/);
    expect(html).toMatch(/class="channel-manage-delete-button"[^>]*>Delete<\/button>/);
    expect(html).not.toContain('Remove from canvas');
    expect(html.match(/<button/g)?.length).toBe(2);
  });
  it('shows a failed delete in the dialog, and disables both buttons while it runs',()=>{
    expect(dialog({step:'confirm',error:'Not allowed'})).toMatch(/role="alert"[^>]*>Not allowed</);
    expect(dialog({step:'confirm',busy:true}).match(/disabled=""/g)?.length).toBe(2);
    expect(dialog({step:'confirm',busy:true})).toContain('Deleting…');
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
