import {mediaPath} from '../media';
import type {Factory,ProjectModule} from './protocol';

type WithPanels = {panels?:{type:string;value:unknown}[]};
export type MediaRun = WithPanels & {id:string;steps?:WithPanels[]};

function declared(run:MediaRun,name:string) {
  return [run,...(run.steps ?? [])].some(step=>step.panels?.some(panel=>
    panel.type==='media' && Array.isArray(panel.value) && panel.value.some(file=>file?.name===name)));
}

const png = Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
const ebml = Buffer.from('1a45dfa3','hex');
const webm = Buffer.from('4282847765626d','hex'); // EBML DocType "webm"
function contentType(name:string,data:Buffer) {
  if (!Buffer.isBuffer(data)) return;
  if (name.endsWith('.png')) {
    if (data.length>8*1024*1024 || data.length<33 || !data.subarray(0,png.length).equals(png)) return;
    const pixels = data.readUInt32BE(16) * data.readUInt32BE(20);
    if (pixels>0 && pixels<=32_000_000) return 'image/png';
  } else if (data.length<=32*1024*1024 && data.subarray(0,4).equals(ebml) &&
             data.subarray(0,128).includes(webm)) return 'video/webm';
}

// Browsers request a single byte range when seeking a local replay.
function serve(bytes:Buffer,type:string,range:string|null) {
  const headers = new Headers({'Content-Type':type,'Accept-Ranges':'bytes'});
  const size = bytes.length;
  if (range) {
    const invalid = ()=>new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) return invalid();
    const [,from,to] = match;
    const start = from ? Number(from) : Math.max(0,size-Number(to));
    const end = from && to ? Math.min(size-1,Number(to)) : size-1;
    if (start>end) return invalid();
    headers.set('Content-Range','bytes '+start+'-'+end+'/'+size);
    bytes = bytes.subarray(start,end+1);
  }
  headers.set('Content-Length',String(bytes.length));
  return new Response(new Uint8Array(bytes),{headers,status:range?206:200});
}

export function readMedia(factory:Factory,present:ProjectModule['present'],request:Request,id:string,name:string) {
  if (!factory.media) return;
  const url = new URL(request.url);
  if (url.pathname+url.search!==mediaPath(id,name)) return;
  try {
    const run = present(factory.getState()).runs?.find(r=>r.id===id);
    if (!run || !declared(run,name)) return;
    // The adapter verifies its evidence before returning bytes. Only it can access the storage.
    const data = factory.media(id,name);
    const type = contentType(name,data);
    if (type) return serve(data,type,request.headers.get('range'));
  } catch {
    // Missing or changed evidence must not expose adapter or filesystem errors.
  }
}
