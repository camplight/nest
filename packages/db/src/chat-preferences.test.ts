import {it,expect} from 'vitest';
import Database from 'better-sqlite3';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openProductDb} from './index';

function withStore(run:(store:ReturnType<typeof openProductDb>)=>void){
  const store=openProductDb(':memory:');
  try {run(store);} finally {store.close();}
}

it('stars a channel once and keeps the first starred time',()=>withStore(({chatPreferences})=>{
  const first=chatPreferences.setStarred('h','c',true,100);
  expect(first).toMatchObject({starred:true,starredAt:100});
  const again=chatPreferences.setStarred('h','c',true,105);
  expect(again).toMatchObject({starred:true,starredAt:100});
}));

it('unstar clears starredAt',()=>withStore(({chatPreferences})=>{
  chatPreferences.setStarred('h','c',true,100);
  expect(chatPreferences.setStarred('h','c',false)).toMatchObject({starred:false,starredAt:null});
}));

it('recordVisit keeps the later time',()=>withStore(({chatPreferences})=>{
  chatPreferences.recordVisit('h','c',200);
  chatPreferences.recordVisit('h','c',100);
  expect(chatPreferences.list('h',['c'])[0].lastVisitedAt).toBe(200);
}));

it('list reports own delivered messages without a preference row',()=>withStore(({db,chatPreferences})=>{
  db.prepare('INSERT INTO product_message_requests VALUES (?,?,?,?,?,?,?,?,?)').run('r','h','h','c','hash','hash','e',299,300);
  expect(chatPreferences.list('h',['c'])).toEqual([{channelId:'c',starred:false,starredAt:null,lastVisitedAt:0,lastOwnMessageAt:300}]);
}));

it('list ignores channels not asked for',()=>withStore(({chatPreferences})=>{
  chatPreferences.setStarred('h','a',true);
  chatPreferences.recordVisit('h','b',5);
  chatPreferences.recordVisit('other','a',5);
  expect(chatPreferences.list('h',['b']).map(p=>p.channelId)).toEqual(['b']);
  expect(chatPreferences.list('h',[])).toEqual([]);
}));

it('migration backfills project stars and activity',()=>{
  const dir=mkdtempSync(join(tmpdir(),'nest-chat-pref-'));
  const path=join(dir,'product.sqlite');
  try {
    const first=openProductDb(path);
    first.projects.createProject({id:'p',name:'P',description:'',createdAt:10,ownerId:'owner',channelId:'chan',collaboration:'private'});
    first.db.prepare('INSERT INTO product_project_preferences(project_id,human_id,starred,last_activity_at) VALUES (?,?,?,?)').run('p','owner',1,500);
    first.db.prepare("DELETE FROM product_migrations WHERE name='025_chat_preferences'").run();
    first.db.exec('DROP TABLE product_chat_preferences');
    first.close();
    const second=openProductDb(path);
    try {
      expect(second.chatPreferences.list('owner',['chan'])).toEqual([{channelId:'chan',starred:true,starredAt:500,lastVisitedAt:500,lastOwnMessageAt:0}]);
    } finally {second.close();}
  } finally {rmSync(dir,{recursive:true,force:true});}
});
