import { apiRequest } from '../api';

export function encodePhoto(file:File){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=()=>reject(Error('Unable to read photo.'));
    reader.readAsDataURL(file);
  });
}

export async function allPages(path:string,token:string){
  const items:any[]=[];
  for(let page=1;;page++){
    const data=await apiRequest(path+'?page_size=100&page='+page,{token});
    const batch=Array.isArray(data)?data:data.items;
    items.push(...batch);
    if(batch.length<100 || items.length>=data.total)return items;
  }
}

export function matches(query:string, ...fields:unknown[]){
  const search=query.trim().toLowerCase().replace(/[০-৯]/g,d=>String(d.charCodeAt(0)-2534));
  return fields.join(' ').toLowerCase().includes(search);
}

export function downloadCsv(name:string,rows:Record<string,unknown>[]){
  if(!rows.length)return;
  function cell(value:unknown){
    const raw=String(value??'');
    const safe=/^[\s\p{Cc}]*[=+@-]/u.test(raw)?"'"+raw:raw;
    return '"'+safe.replaceAll('"','""')+'"';
  }
  const keys=Object.keys(rows[0]);
  const csv=[keys,...rows.map(row=>keys.map(key=>row[key]))].map(row=>row.map(cell).join(',')).join('\r\n');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
  a.download='LenDen-'+name+'-'+new Date().toISOString().slice(0,10)+'.csv';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
