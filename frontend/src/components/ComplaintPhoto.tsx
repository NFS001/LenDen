import {useEffect, useRef, useState} from 'react';
import {useLocale} from '../locale';

export function ComplaintPhoto({disabled}:{disabled:boolean}) {
  const {t}=useLocale();
  const input=useRef<HTMLInputElement>(null);
  const [preview,setPreview]=useState('');
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview)},[preview]);
  return <div className="grid min-w-0 gap-2">
    <label className="grid gap-1">
      <span>{t('Product photo (optional)')}</span>
      <small>{t('Show the damage or what arrived. The supplier can see this photo.')}</small>
      <input ref={input} type="file" name="photo" className="w-full min-w-0" accept="image/jpeg,image/png"
        disabled={disabled} onChange={e=>{
          const file=e.target.files?.[0];
          setPreview(file?URL.createObjectURL(file):'');
        }}/>
    </label>
    {preview&&<div className="flex flex-wrap items-center gap-3">
      <img src={preview} alt={t('Complaint photo')} className="max-h-32 max-w-full rounded-lg"/>
      <button type="button" disabled={disabled} className="service-secondary" onClick={()=>{
        if(input.current)input.current.value='';
        setPreview('');
      }}>{t('Remove photo')}</button>
    </div>}
  </div>;
}
