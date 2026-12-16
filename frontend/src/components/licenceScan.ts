import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';

export function licenceFields(text:string){
  const lines=text.replace(/[০-৯]/g,d=>String(d.charCodeAt(0)-0x9e6)).split(/\r?\n/).map(line=>line.trim());
  const result={business_name:'',trade_license_no:''};
  if(!/trade\s*licen[cs]e|ট্রেড\s*লাইসেন্স/i.test(text))return result;
  for(const line of lines){
    const name=line.match(/(?:business name|name of (?:the )?(?:business|shop|firm|establishment)|shop name|firm name|ব্যবসা প্রতিষ্ঠানের নাম|প্রতিষ্ঠানের নাম|ব্যবসার নাম|দোকানের নাম)\s*(?:[:–-]|ঃ)?\s*(.+)/i)?.[1]?.trim();
    const number=line.match(/(?:licen[cs]e|লাইসেন্স)\s*(?:no\.?|number|নং|নম্বর|নাম্বার)?\s*(?:[:#–-]|ঃ)?\s*([A-Z0-9][A-Z0-9./-]{3,39})/i)?.[1];
    if(name && name.length<=120 && /\p{L}.*\p{L}/u.test(name)) result.business_name=name;
    if(number && /\d/.test(number))result.trade_license_no=number;
  }
  return result;
}

export async function scanLicence(file:File){
  let timer=0;
  try{
    return await Promise.race([readFile(file),new Promise<never>((_,reject)=>{
      timer=window.setTimeout(()=>reject(Error('Scan timed out')),30000);
    })]);
  }finally{clearTimeout(timer)}
}

async function readFile(file:File){
  if(file.size>5*1024*1024)throw Error('File too large');
  async function recognize(image:File|HTMLCanvasElement){
    const {createWorker}=await import('tesseract.js');
    const worker=await createWorker(['eng','ben'],1,{workerPath:new URL(workerPath,location.href).href,
      corePath:new URL(corePath,location.href).href,langPath:location.origin+'/ocr',gzip:false,
      errorHandler:()=>{/* The scan falls back to manual review. */}});
    try{return licenceFields((await worker.recognize(image)).data.text)}
    finally{await worker.terminate()}
  }
  if(!/\.pdf$/i.test(file.name))return recognize(file);
  const lib=await import('pdfjs-dist');
  lib.GlobalWorkerOptions.workerSrc=(await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const task=lib.getDocument({data:await file.arrayBuffer(),isEvalSupported:false} as Parameters<typeof lib.getDocument>[0]);
  try{
    const pdf=await task.promise;
    let text='';
    for(let i=1;i<=Math.min(pdf.numPages,4);i++){
      const page=await pdf.getPage(i);
      for(const item of (await page.getTextContent()).items){
        if('str' in item)text+=item.str+(item.hasEOL?'\n':' ');
      }
      text+='\n';
    }
    const fields=licenceFields(text);
    if(fields.business_name && fields.trade_license_no)return fields;
    const page=await pdf.getPage(1);
    const size=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:2000/Math.max(size.width,size.height)});
    const canvas=document.createElement('canvas');
    canvas.width=viewport.width;canvas.height=viewport.height;
    await page.render({canvas,viewport}).promise;
    const photo=await recognize(canvas);
    return {business_name:fields.business_name||photo.business_name,trade_license_no:fields.trade_license_no||photo.trade_license_no};
  }finally{await task.destroy()}
}
