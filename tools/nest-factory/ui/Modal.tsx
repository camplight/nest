import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function Modal({title,close,children}:{title:string;close:()=>void;children:ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog = ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} aria-labelledby="modal-title" onCancel={close}
    onClick={e=>{if(e.target===e.currentTarget) close()}}>
    <div className="dialog-content">
      <div className="inline"><h2 id="modal-title">{title}</h2><button className="icon-btn push" onClick={close} aria-label="Close"><X size={20}/></button></div>
      {children}
    </div>
  </dialog>;
}
