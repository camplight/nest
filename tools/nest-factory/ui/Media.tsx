import { useState } from 'react';
import { Image, Maximize2, Video } from 'lucide-react';
import { mediaPath, type Attachment } from '../media';
import { Modal } from './Modal';

function Preview({id,file}:{id:string;file:Attachment}) {
  const [zoom,setZoom] = useState(false);
  const [failed,setFailed] = useState(false);
  const src = mediaPath(id,file.name);
  if (!src) return null;
  const video = file.name.endsWith('.webm');
  if (failed) return <p className="media-missing">{file.title} is unavailable. Recheck the run evidence.</p>;
  if (video) return <figure className="replay">
    <figcaption className="inline"><Video size={15}/>{file.title}</figcaption>
    <video src={src} controls playsInline preload="metadata" aria-label={file.title} onError={()=>setFailed(true)}/>
  </figure>;
  return <>
    <button className="snapshot" aria-label={'Enlarge '+file.title} onClick={()=>setZoom(true)}>
      <span className="inline">{file.title}<Maximize2 size={14} className="push"/></span>
      <img src={src} alt={file.title} onError={()=>setFailed(true)}/>
    </button>
    {zoom && <Modal title={file.title} close={()=>setZoom(false)}>
      <img className="enlarged" src={src} alt={file.title} onError={()=>setFailed(true)}/>
    </Modal>}
  </>;
}

export function Media({id,title,files}:{id:string;title:string;files:Attachment[]}) {
  return <section className="media" aria-label={title}>
    <h3 className="inline"><Image size={17}/>{title}</h3>
    <div>{files.map(file=><Preview key={file.name} file={file} id={id}/>)}</div>
  </section>;
}
