// Only canonical, single path components. Never accept adapter-supplied paths or URLs.
export function mediaPath(id:string,name:string) {
  if (typeof id==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id) &&
      typeof name==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\.(png|webm)$/.test(name))
    return '/api/factory/media/'+id+'/'+name;
}

export type Attachment = {name:string;title:string};
