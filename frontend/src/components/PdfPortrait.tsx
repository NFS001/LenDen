import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { ChevronLeft, ChevronRight, Crop } from 'lucide-react';
import { useLocale } from '../locale';

type Point = {x:number; y:number};
type Selection = {start:Point; end:Point};

function bounds({start,end}:Selection) {
  return {x:Math.min(start.x,end.x), y:Math.min(start.y,end.y),
    w:Math.abs(start.x-end.x), h:Math.abs(start.y-end.y)};
}

export function PdfPortrait({file,onChoose,onCancel}:{
  file:File; onChoose:(image:File)=>void; onCancel:()=>void;
}) {
  const {t}=useLocale();
  const [pdf,setPdf]=useState<PDFDocumentProxy>();
  const [page,setPage]=useState(1);
  const [rendered,setRendered]=useState(0);
  const [error,setError]=useState('');
  const [selection,setSelection]=useState<Selection>();
  const canvas=useRef<HTMLCanvasElement>(null);
  const valid=useRef(false);
  const crop=selection && bounds(selection);
  const ready=rendered===page;
  useEffect(()=>{
    let task: PDFDocumentLoadingTask | undefined;
    let cancelled=false;
    valid.current=true;
    async function open(){
      const [lib,worker,data]=await Promise.all([
        import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'), file.arrayBuffer()
      ]);
      if(cancelled) return;
      lib.GlobalWorkerOptions.workerSrc=worker.default;
      task=lib.getDocument({data:new Uint8Array(data), maxImageSize:24_000_000, enableXfa:false});
      const doc=await task.promise;
      if(!cancelled) setPdf(doc);
    }
    open().catch(()=>{if(!cancelled) setError('Choose an unlocked, readable PDF or a portrait image.');});
    return ()=>{cancelled=true;valid.current=false;void task?.destroy();};
  },[file]);

  useEffect(()=>{
    if(!pdf) return;
    let cancelled=false;
    let cancelRender:(()=>void)|undefined;
    async function draw(doc:PDFDocumentProxy){
      const source=await doc.getPage(page);
      const target=canvas.current;
      if(!target || cancelled) return;
      const size=source.getViewport({scale:1});
      const viewport=source.getViewport({scale:2000/Math.max(size.width,size.height)});
      target.width=Math.ceil(viewport.width);
      target.height=Math.ceil(viewport.height);
      const task=source.render({canvas:target,viewport,background:'white'});
      cancelRender=()=>task.cancel();
      await task.promise;
      if(!cancelled) setRendered(page);
    }
    draw(pdf).catch(()=>{if(!cancelled) setError('Unable to display this page. Choose another portrait.');});
    return ()=>{cancelled=true;cancelRender?.();};
  },[pdf,page]);

  function changePage(next:number){
    setSelection(undefined);
    setRendered(0);
    setPage(next);
  }
  function point(e:PointerEvent<HTMLCanvasElement>){
    const r=e.currentTarget.getBoundingClientRect();
    const clamp=(v:number)=>Math.max(0,Math.min(1,v));
    return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)};
  }
  function choose(){
    const source=canvas.current;
    if(!source || !ready) return;
    const {x,y,w,h}=crop ?? {x:0,y:0,w:1,h:1};
    const out=document.createElement('canvas');
    out.width=Math.round(source.width*w);
    out.height=Math.round(source.height*h);
    out.getContext('2d')!.drawImage(source,source.width*x,source.height*y,out.width,out.height,0,0,out.width,out.height);
    out.toBlob(blob=>{
      if(!valid.current) return;
      if(blob) onChoose(new File([blob],'portrait.png',{type:'image/png'}));
      else setError('Unable to display this page. Choose another portrait.');
    },'image/png');
  }
  return <div className="pdf-portrait">
    {error ? <p role="alert">{t(error)}</p> : <>
      <p>{t('Choose the page with the portrait. Drag around the face to crop, or use the entire page.')}</p>
      <div className="pdf-pages">
        <button type="button" aria-label={t('Previous page')} disabled={!ready || page===1} onClick={()=>changePage(page-1)}><ChevronLeft size={18}/></button>
        <span role="status">{pdf && ready ? t('Page {} of {}',page,pdf.numPages):t('Loading…')}</span>
        <button type="button" aria-label={t('Next page')} disabled={!ready || !pdf || page===pdf.numPages} onClick={()=>changePage(page+1)}><ChevronRight size={18}/></button>
      </div>
      <div className="pdf-canvas" hidden={!ready}>
        <canvas ref={canvas} aria-label={t('Portrait page')}
          onPointerDown={e=>{
            e.currentTarget.setPointerCapture(e.pointerId);
            const start=point(e);
            setSelection({start,end:start});
          }}
          onPointerMove={e=>{
            if(!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const end=point(e);
            setSelection(prev=>prev && {...prev,end});
          }}
          onPointerCancel={()=>setSelection(undefined)}
          onPointerUp={()=>{if(crop && (crop.w<0.04 || crop.h<0.04)) setSelection(undefined);}}/>
        {crop && <span style={{left:crop.x*100+'%',top:crop.y*100+'%',width:crop.w*100+'%',height:crop.h*100+'%'}}/>}
      </div>
      {crop && <button type="button" onClick={()=>setSelection(undefined)}>{t('Reset crop')}</button>}
      <button type="button" className="use-portrait" disabled={!ready || !!crop && (crop.w<0.04 || crop.h<0.04)} onClick={choose}>
        <Crop size={16}/>{t(crop?'Use cropped portrait':'Use this page')}
      </button>
    </>}
    <button type="button" onClick={onCancel}>{t('Cancel')}</button>
  </div>;
}
