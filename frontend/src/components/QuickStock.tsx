import {useEffect, useRef, useState} from 'react';
import {ScanLine, X} from 'lucide-react';
import {apiRequest} from '../api';
import {useLocale} from '../locale';
import {StockEntry, type Item} from './StockEntry';

export function QuickStock({token}:{token:string}) {
  const {t, lang}=useLocale();
  const dialog=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false);
  const [items,setItems]=useState<Item[]>([]);
  const [error,setError]=useState('');
  async function load() {
    setError('');
    try {
      const data=await apiRequest<Item[]>('/inventory/items',{token});
      setItems(data.map(i=>({...i, quantity:Number(i.quantity),displayName:(lang==='bn' && i.name_bn)||i.name||''})));
    } catch(e) {setError(e instanceof Error?e.message:t('Could not load inventory.'))}
  }
  useEffect(()=>{
    if(open) dialog.current?.showModal();
  },[open]);
  return <>
    <button className="quick-scan" type="button" title={t('Quick stock')} aria-label={t('Quick stock')}
      onClick={()=>{setItems([]);setOpen(true);void load()}}><ScanLine size={22}/><span className="scan-text">{t("Scan")}</span></button>
    {open && <dialog ref={dialog} className="quick-stock" aria-label={t('Quick stock')} onClose={()=>setOpen(false)}>
      <button className="quick-close" aria-label={t('Close')} onClick={()=>dialog.current?.close()}><X size={19}/></button>
      {error && <p role="alert">{error}</p>}
      <StockEntry token={token} items={items} quick refresh={async()=>{
        window.dispatchEvent(new Event('lenden-stock'));
        await load();
      }}/>
    </dialog>}
  </>;
}
