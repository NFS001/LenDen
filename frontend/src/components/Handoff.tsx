import {ComplaintPhoto} from './ComplaintPhoto';
import {reportImage} from './reportImage';
import {useState} from 'react';
import {apiRequest} from '../api';
import {useLocale} from '../locale';

type Props={id:number;token:string;stage:string;issue?:number;refresh:()=>void};
export function Handoff({id,token,stage,issue,refresh}:Props){
  const {t}=useLocale();
  const [products,setProducts]=useState<{key:string;label:string}[]>([]);
  async function loadLines(){
    try{
      const {order}=await apiRequest('/orders/'+id+'/summary',{token});
      setProducts(order.items.flatMap((i:any)=>[
        ...(i.confirmed_packs?[{key:i.id+':'+i.product_id,label:i.product_name}]:[]),
        ...(i.replacement?.status==='approved'?[{key:i.id+':'+i.replacement.product_id,label:i.replacement.product_name}]:[])
      ]));
    }catch(e:any){setError(e.message)}
  }
  const [code,setCode]=useState('');
  const [pending,setPending]=useState(false);
  const [sent,setSent]=useState(false);
  const [error,setError]=useState('');
  const arrived=stage==='arrived';
  if(!arrived && stage!=='delivered_in_inspection')return null;
  async function submit(form?:FormData){
    if(pending)return;
    setPending(true);setError('');
    try{
      if(form){
        const line=products.find(p=>p.key===form.get('product'));
        if(!line)return;
        const [line_id,product_id]=line.key.split(':').map(Number);
        const shortage=form.get('kind')===t('Missing items')?{line_id,product_id,missing:Number(form.get('units'))}:undefined;
        const description=[line.label,form.get('kind'),form.get('units')+' '+t('units'),form.get('reason'),t('Requested remedy')+' · '+form.get('remedy')].join(' — ');
        await apiRequest('/orders/'+id+'/complaints',{token,method:'POST',body:JSON.stringify({description,order_line_id:String(line_id),shortage,photo:await reportImage(form.get("photo"))})});
        setSent(true);refresh();
      }else{
        const response=await apiRequest('/retailer/orders/'+id+'/delivery/otp',{token,method:'POST'});
        setCode(response.code);
        window.setTimeout(()=>setCode(current=>current===response.code?'':current),300000);
      }
    }catch(e:any){setError(t(e.message))}
    finally{setPending(false)}
  }
  return <div className="handoff space-y-2 rounded-xl bg-white border border-stone-200 p-4 text-sm">
    {arrived&&<>
      <strong>{t('Check the goods before sharing the code.')}</strong>
      <p>{t('Give this code only to the driver at your shop. Confirm quantities separately after handoff.')}</p>
      {code&&<p><strong className="text-2xl tracking-widest" role="status">{code}</strong> · {t('Valid for 5 minutes')}</p>}
      <button type="button" disabled={pending} className="bg-emerald-900 text-white rounded-lg px-4 py-2"
        onClick={()=>submit()}>{t(code?'Get a new code':'Generate delivery code')}</button>
    </>}
    {issue||sent?<p className="rounded-lg bg-amber-50 p-3" role="status">{t('Issue reported. Awaiting review in Complaints.')}</p>:
      <details onToggle={e=>{if(e.currentTarget.open)void loadLines()}}><summary className="cursor-pointer text-red-800 font-semibold">{t('Report Issue')}</summary>
        <form className="grid gap-2 mt-3" onSubmit={e=>{e.preventDefault();void submit(new FormData(e.currentTarget))}}>
          <label>{t('Issue')}<select name="kind">{['Missing items','Damaged items','Wrong items'].map(k=><option key={k}>{t(k)}</option>)}</select></label>
          <label>{t('Product')}<select required name="product">{products.map(p=><option key={p.key} value={p.key}>{p.label}</option>)}</select></label>
          <label>{t('Affected units')}<input type="number" name="units" required min="1" defaultValue="1"/></label>
          <label>{t('Product and details')}<textarea required name="reason" rows={2} maxLength={500}/></label>
          <label>{t('Requested remedy')}<select name="remedy">{['Refund','Replacement','Reduce invoice balance'].map(k=><option key={k}>{t(k)}</option>)}</select></label>
          <ComplaintPhoto key={id} disabled={pending}/>
          <button disabled={pending||!products.length} className="rounded-lg bg-emerald-900 text-white p-2">{t('Send report')}</button>
        </form>
      </details>}
    {error&&<p role="alert">{error}</p>}
  </div>
}
