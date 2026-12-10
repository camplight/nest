import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {AccessGateCard} from './CanvasAccessGate';

const noop = () => {};
const card = (over: Partial<Parameters<typeof AccessGateCard>[0]> = {}) => renderToStaticMarkup(<AccessGateCard canvasName="Forum Business" ownerName="admin"
  mentioner="admin" chatTitle="Payments" note="" role="view" status="idle" onNote={noop} onRole={noop} onRequest={noop} onBack={noop} {...over}/>);

describe('AccessGateCard', () => {
  it('says who mentioned the person, in which chat and on which canvas, and offers a request', () => {
    const html = card();
    expect(html).toContain('You were mentioned on a canvas you can&#x27;t open yet');
    expect(html).toContain('<b>admin</b> mentioned you in <b>Payments</b>, on <b>Forum Business</b>. Ask admin for access to open it.');
    expect(html).toContain('aria-label="Message to admin"');
    expect(html).toContain('Ask to edit');
    expect(html).toContain('>Request access</button>');
  });
  it('without a mention, says the chat is on the canvas', () => {
    expect(card({mentioner: null})).toContain('<b>Payments</b> is on <b>Forum Business</b>. Ask admin for access to open it.');
  });
  it('shows a sent request, and a declined one with a way to ask again', () => {
    const sent = card({status: 'requested'});
    expect(sent).toMatch(/<button[^>]*disabled=""[^>]*>Requested<\/button>/);
    expect(sent).toContain('Request sent. admin sees it under Needs you');
    const declined = card({status: 'declined'});
    expect(declined).toContain('admin said no for now. You can ask again.');
    expect(declined).toContain('>Request access</button>');
  });
});
