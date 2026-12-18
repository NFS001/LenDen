import {useEffect,useState} from 'react';
import {reportImage} from './reportImage';
import {money,code} from './orderTools';
import {apiRequest} from '../api';
import {useLocale} from '../locale';

export function QuantityReview({id,token,role,refresh,status,reviewing}:{status:string;reviewing:(id?:number)=>void;id:number;token:string;role:string;refresh:()=>void}){
  const {t,lang}=useLocale();
  const [failed,fail]=useState(false);
  const [data,set]=useState<any>();
  const [error,say]=useState('');
  const [busy,setBusy]=useState(false);
  const [line,selectLine]=useState(0);
  const path='/complaints/'+id;
  useEffect(()=>{
    let active=true;
    let first=true,loading=false;
    async function update(){
      if(loading||document.hidden)return;
      loading=true;
      try{
        const d=await apiRequest(path+'/quantity'+(first?'':'?photos=false'),{token});
        if(!active)return;
        const includePhotos=first;
        fail(false);
        set((prev:any)=>({...d,photos:includePhotos?d.photos:prev?.photos||{}}));
        reviewing(["escalated","approved"].includes(d.review?.state)?id:undefined);
        first=false;
      }catch{if(active)fail(true)}finally{loading=false}
    }
    void update();
    const timer=setInterval(update,15000);
    window.addEventListener('focus',update);
    return ()=>{active=false;clearInterval(timer);window.removeEventListener('focus',update)};
  },[path,token,reviewing,id]);
  const q=data?.review;
  if(failed)return <p role="alert">{t('Delivery proof unavailable. Retrying…')}</p>;
  if(!data)return <p role="status">{t('Loading…')}</p>;
  const supplier=role==='supplier',admin=role==='admin';
  const parts:any[]=q.lines||[q];
  const proof=(p:any)=>data.quantities.find((v:any)=>v.line_id===p.line&&v.product_id===p.product)?.units??(p===q?q.proof:undefined);
  const matched=parts.every(p=>proof(p)===p.expected)&&(q.units==null||q.proof===q.units);
  const decision={received:q.received,counts:parts.map(p=>p.received)};
  const summary=parts.length>1?parts.length+' '+t('Products'):q.received+' '+t('units');
  const item=data.lines?.[line];
  async function change(action:string,body:object){
    setBusy(true);say('');
    try{
      await apiRequest('/'+role+path+'/'+action,{token,method:'POST',body:JSON.stringify(body)});
      const next=await apiRequest(path+'/quantity',{token});
      set(next);reviewing(next.review?.state==='approved'?id:undefined);
      refresh();window.dispatchEvent(new Event('lenden-finance'));window.dispatchEvent(new Event('lenden-stock'));
    }catch(err:any){say(t(err.message))}finally{setBusy(false)}
  }
  return <div className="case-proof">
    {q.name&&<div className="count-list"><strong>{t('Retailer reported missing units')}</strong>
      {parts.map(p=><div key={p.line+'-'+p.product}>
        <b>{p.name}</b><span>{t('Expected')} {p.expected} · {t('Retailer received')} {p.received} · {t('Delivery proof')} {proof(p)??'—'}</span>
        <strong>{t('Missing units')} {p.expected-p.received} · {money(p.amount,lang==='bn')}</strong>
      </div>)}</div>}
    {Object.entries(data.photos).map(([who,image])=><figure key={who}>
      <figcaption className="font-semibold">{t(who==='retailer'?'Retailer’s photo':'Supplier’s photo')}</figcaption>
      <img alt={t('Complaint photo')} className="max-h-96 max-w-full rounded-lg object-contain" src={'data:image/jpeg;base64,'+image}/>
    </figure>)}
    <strong>{t('Delivery proof')}</strong>
    {data.route&&<p>{code(data.route,'DLV')} · {data.driver_name} {data.driver&&code(data.driver,'DRV')}</p>}
    {data.delivered_at&&<p>{new Date(data.delivered_at).toLocaleString(lang==='bn'?'bn-BD':'en-GB',{timeZone:'Asia/Dhaka'})}</p>}
    {data.otp_verified&&<p>✓ {t('Delivery code verified')}</p>}
    {!!data.quantities.length&&<details><summary>{t('Recorded quantities')}</summary>
      {data.quantities.map((r:any)=><p key={r.line_id+'-'+r.product_id}>{data.products[r.product_id]} · {r.units} {t('units')}</p>)}</details>}
    {data.timeline.map((step:any,i:number)=><small key={i}>{i?'→ ':'✓ '}{t(step.status)} · {new Date(step.at).toLocaleDateString(lang==='bn'?'bn-BD':'en-GB')}</small>)}
    {role==='retailer'&&status!=='resolved'&&!data.photos.retailer&&<label>{t('Attach a photo')}<input type="file" disabled={busy} accept="image/jpeg,image/png" onChange={async e=>{
      const file=e.target.files?.[0];if(!file)return;
      e.target.value='';
      setBusy(true);say('');
      try{
        const image=await reportImage(file);
        await apiRequest(path+'/photo',{token,method:'POST',body:JSON.stringify({image})});
        set(await apiRequest(path+'/quantity',{token}));
      }catch(err:any){say(t(err.message))}finally{setBusy(false)}
    }}/></label>}
    {role==='retailer'&&status==='open'&&!q.state&&data.ready&&item&&<details>
      <summary>{t('Report the received quantity')}</summary>
      <form className="grid gap-2" onSubmit={e=>{
        e.preventDefault();
        const units=Number(new FormData(e.currentTarget).get('received'));
        void change('count',{line_id:item.line_id,product_id:item.product_id,missing:item.expected-units});
      }}>
        <label>{t('Product')}<select className="w-full border rounded p-2" value={line} onChange={e=>selectLine(Number(e.target.value))}>
          {data.lines.map((l:any,i:number)=><option key={i} value={i}>{data.products[l.product_id]} · {l.expected} {t('units')}</option>)}
        </select></label>
        <label>{t('Total units received')}<input key={line} className="w-full border rounded p-2" name="received" type="number" required min={0} max={item.expected-1}/></label>
        <button className="service-secondary" disabled={busy}>{t('Send count to supplier')}</button>
      </form>
    </details>}
    {q.state&&<>
    <strong>{t(q.state)}</strong>
    {q.units!=null&&<p>{t('Driver statement')} · {q.units} · {q.note}</p>}
    {q.evidence&&<p>{t('Supplier evidence')} · {q.evidence}</p>}
    {q.decision&&<p>{t('Decision reason')} · {q.decision}</p>}
    {q.amount&&<p>{t('Disputed amount')} · {money(q.amount,lang==='bn')}</p>}
    {supplier&&status==='open'&&parts.every(p=>proof(p)!=null&&proof(p)>=p.received)&&['reported','answered','asked'].includes(q.state)&&
      <button type="button" className="service-secondary" disabled={busy} onClick={()=>void change('approve-shortage',decision)}>
        {t('Approve received quantity')} · {summary}
      </button>}
    {q.state==='approved'&&(role==='retailer'?<div className="grid gap-2">
      <p>{t('Check all other items are complete. This updates stock and the invoice and releases eligible payments.')}</p>
      <button type="button" className="service-secondary" disabled={busy} onClick={()=>void change('settle',decision)}>
        {t('Confirm adjusted delivery')} · {summary}
      </button>
    </div>:<p>{t('Waiting for the shop to confirm delivery.')}</p>)}
    {q.state==='reported'&&!data.ready&&<p>{t('Wait for the driver to finish the handoff.')}</p>}
    {q.state==='answered'&&!matched&&<p>{t('Counts differ. Resolve the shortage with the shop.')}</p>}
    {(supplier&&status==="open"&&q.state!=="approved"&&data.ready&&q.proof!=null||
      admin&&['escalated','verified'].includes(q.state))&&
      <form className="grid gap-2" onSubmit={async e=>{
        e.preventDefault();const f=new FormData(e.currentTarget);
        const action=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
        setBusy(true);say('');
        try{
          await apiRequest('/'+role+path+'/'+(admin?'quantity':action),{token,method:'POST',
            body:JSON.stringify({reason:f.get('reason'),action})});
          set(await apiRequest(path+'/quantity',{token}));refresh();
        }catch(e:any){say(t(e.message))}finally{setBusy(false)}
      }}>
        {<label>{t('Evidence and reason')}<textarea className="w-full border rounded p-2" required name="reason" minLength={5} maxLength={600}/></label>}
        {supplier?<button className="service-secondary" disabled={busy} value='escalate'>
          {t('Escalate to Admin')}</button>:
          q.state==='verified'?<button disabled={busy} className="service-secondary" value="overturn">{t('Reverse penalty')}</button>:<>
          <p>{t('Check independent evidence. A driver statement alone is insufficient.')}</p>
          <button disabled={busy} value="dismiss" className="service-secondary">{t('Close without penalty')}</button>
          <button disabled={busy} value="supplier" className="service-secondary">{t('Uphold retailer claim')}</button>
          <button disabled={busy} value="driver" className="service-secondary">{t('Record verified driver incident')}</button>
          <button disabled={busy||!matched} value="verify" className="text-red-800 border rounded-lg p-2">{t('Verify false claim and deduct 50 points')}</button>
        </>}
      </form>}
    </>}
    {error&&<p role="alert">{error}</p>}
  </div>
}
