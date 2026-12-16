import {useEffect,useState} from 'react';
import {money,code} from './orderTools';
import {apiRequest} from '../api';
import {useLocale} from '../locale';

export function QuantityReview({id,token,role,refresh,status,reviewing}:{status:string;reviewing:(id?:number)=>void;id:number;token:string;role:string;refresh:()=>void}){
  const {t,lang}=useLocale();
  const [failed,fail]=useState(false);
  const [data,set]=useState<any>();
  const [error,say]=useState('');
  const [busy,setBusy]=useState(false);
  const path='/complaints/'+id;
  useEffect(()=>{
    let active=true;
    const update=()=>apiRequest(path+'/quantity',{token}).then(d=>{if(active){fail(false);set(d);reviewing(d.review?.state==="escalated"?id:undefined)}}).catch(()=>{if(active)fail(true)});
    void update();
    const timer=setInterval(update,10000);
    return ()=>{active=false;clearInterval(timer)};
  },[path,token,reviewing,id]);
  const q=data?.review;
  if(failed)return <p role="alert">{t('Delivery proof unavailable. Retrying…')}</p>;
  if(!data)return <p role="status">{t('Loading…')}</p>;
  const supplier=role==='supplier',admin=role==='admin',matched=q.expected===q.proof&&(q.units==null||q.proof===q.units);
  return <div className="case-proof">
    <strong>{t('Delivery proof')}</strong>
    {data.route&&<p>{code(data.route,'DLV')} · {data.driver_name} {data.driver&&code(data.driver,'DRV')}</p>}
    {data.delivered_at&&<p>{new Date(data.delivered_at).toLocaleString(lang==='bn'?'bn-BD':'en-GB',{timeZone:'Asia/Dhaka'})}</p>}
    {data.otp_verified&&<p>✓ {t('Delivery code verified')}</p>}
    {!!data.quantities.length&&<details><summary>{t('Recorded quantities')}</summary>
      {data.quantities.map((r:any)=><p key={r.line_id+'-'+r.product_id}>{data.products[r.product_id]} · {r.units} {t('units')}</p>)}</details>}
    {data.timeline.map((step:any,i:number)=><small key={i}>{i?'→ ':'✓ '}{t(step.status)} · {new Date(step.at).toLocaleDateString(lang==='bn'?'bn-BD':'en-GB')}</small>)}
    {Object.entries(data.photos).map(([who,image])=><figure key={who}><figcaption>{t(who)}</figcaption>
      <img alt={t('Complaint photo')} className="max-h-64" src={'data:image/jpeg;base64,'+image}/></figure>)}
    {!admin&&status!=='resolved'&&!data.photos[role]&&<label>{t('Attach a photo')}<input type="file" disabled={busy} accept="image/jpeg,image/png" onChange={async e=>{
      const file=e.target.files?.[0];if(!file)return;
      setBusy(true);say('');
      try{
        const image=await createImageBitmap(file);
        const canvas=document.createElement('canvas'),scale=Math.min(1,900/Math.max(image.width,image.height));
        canvas.width=image.width*scale;canvas.height=image.height*scale;
        canvas.getContext('2d')?.drawImage(image,0,0,canvas.width,canvas.height);image.close();
        await apiRequest(path+'/photo',{token,method:'POST',body:JSON.stringify({image:canvas.toDataURL('image/jpeg',.75).split(',')[1]})});
        set(await apiRequest(path+'/quantity',{token}));
      }catch(err:any){say(t(err.message))}finally{setBusy(false)}
    }}/></label>}
    {q.state&&<>
    <strong>{q.name} · {t(q.state)}</strong>
    <p>{t('Expected')} {q.expected} · {t('Retailer received')} {q.received}</p>
    {q.proof!=null&&<p>{t('Delivery proof')} {q.proof} · {q.driver_name}</p>}
    {q.units!=null&&<p>{t('Driver statement')} · {q.units} · {q.note}</p>}
    {q.evidence&&<p>{t('Supplier evidence')} · {q.evidence}</p>}
    {q.decision&&<p>{t('Decision reason')} · {q.decision}</p>}
    {q.amount&&<p>{t('Disputed amount')} · {money(q.amount,lang==='bn')}</p>}
    {q.state==='reported'&&!data.ready&&<p>{t('Wait for the driver to finish the handoff.')}</p>}
    {q.state==='answered'&&!matched&&<p>{t('Counts differ. Resolve the shortage with the shop.')}</p>}
    {(supplier&&status==="open"&&data.ready&&q.proof!=null||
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
