import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {DEFAULT_CARD_WIDTH} from '@nest/schemas';
import {CARD_PLACE_HEIGHT} from './loose';
import {PendingChat} from './PendingChat';

describe('PendingChat',()=>{
  it('is a card-sized status at the landing spot that says the chat is starting',()=>{
    const html=renderToStaticMarkup(<PendingChat at={{x:40,y:60}}/>);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Starting a new chat"');
    expect(html).toContain('Starting chat…');
    expect(html).toContain(`left:40px;top:60px;width:${DEFAULT_CARD_WIDTH}px;height:${CARD_PLACE_HEIGHT}px`);
    expect(html).toContain('class="canvas-pending-chat"');
  });
});
