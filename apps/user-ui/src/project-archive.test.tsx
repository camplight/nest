import {describe,expect,it} from 'vitest';
import type {Project} from '@nest/schemas';
import {inviteNote,keepsProjectPage} from './project-archive';

const project=(id:string,createdAt:number,archived?:boolean):Project=>({id,ownerId:'u',channelId:`c-${id}`,name:`Project ${id}`,description:'',createdAt,...(archived?{archived}:{})});

describe('keepsProjectPage',()=>{
  const projects=[project('a',1)];
  it('keeps the project page when its chat is archived, as long as the project is listed',()=>{
    expect(keepsProjectPage({selectedProject:'a',channelId:'c-a',projects,channels:[{id:'c-a',archivedAt:5}]})).toBe(true);
    expect(keepsProjectPage({selectedProject:'a',channelId:'c-a',projects,channels:[{id:'c-a',archivedAt:null}]})).toBe(true);
  });
  it('lets go when the project or its chat is gone, or another chat is chosen',()=>{
    expect(keepsProjectPage({selectedProject:'a',channelId:'c-a',projects:[],channels:[{id:'c-a',archivedAt:5}]})).toBe(false);
    expect(keepsProjectPage({selectedProject:'a',channelId:'c-a',projects,channels:[]})).toBe(false);
    expect(keepsProjectPage({selectedProject:'a',channelId:'other',projects,channels:[{id:'other'}]})).toBe(false);
  });
});

describe('inviteNote',()=>{
  it('tells the owner of an archived project how to change it, and others who manages invitations',()=>{
    expect(inviteNote({owner:true,archived:true})).toBe('This project is archived. Unarchive it to edit or invite.');
    expect(inviteNote({owner:false,archived:true})).toBe('The project owner manages invitations.');
    expect(inviteNote({owner:false,archived:false})).toBe('The project owner manages invitations.');
    expect(inviteNote({owner:true,archived:false})).toBeNull();
  });
});
