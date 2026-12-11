import {describe,expect,it} from 'vitest';
import {clearOfCards,gridPlacement,slotInArea,type Placed} from './loose';
import {startSpot} from './agent-drop';
import {newChatRequest,newChatSpot} from './new-chat';

const cards:Placed[]=[{x:0,y:0,w:320,h:260},{x:400,y:500,w:320,h:260}];
const area={x:-100,y:-100,w:900,h:700};

describe('newChatSpot',()=>{
  it('uses the area slot, then the drop point, then the view centre clear of other cards',()=>{
    expect(newChatSpot({area,at:{x:5,y:5},centre:{x:0,y:0},cards})).toEqual(slotInArea(area,cards));
    expect(newChatSpot({at:{x:900,y:900},centre:{x:0,y:0},cards})).toEqual(startSpot({x:900,y:900},cards));
    const first=gridPlacement(['new'],{x:160,y:130});
    const dy=clearOfCards(first.bounds,cards);
    expect(dy).toBeGreaterThan(0);
    expect(newChatSpot({centre:{x:160,y:130},cards})).toEqual({x:first.cards[0]!.x,y:first.cards[0]!.y+dy});
    expect(newChatSpot({centre:{x:5000,y:5000},cards})).toEqual({x:gridPlacement(['new'],{x:5000,y:5000}).cards[0]!.x,y:gridPlacement(['new'],{x:5000,y:5000}).cards[0]!.y});
  });
});

describe('newChatRequest',()=>{
  it('names a dropped agent, and otherwise asks the server for the person’s own agent',()=>{
    expect(newChatRequest('Moss')).toEqual({members:[{subscriberType:'AGENT',subscriberId:'Moss'}]});
    expect(newChatRequest()).toEqual({members:[],withPersonalAgent:true});
    expect(newChatRequest('')).toEqual({members:[],withPersonalAgent:true});
  });
});
