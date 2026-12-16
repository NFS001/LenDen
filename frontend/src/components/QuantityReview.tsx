import {useEffect,useState} from 'react';
import {apiRequest} from '../api';
import {useLocale} from '../locale';

export function QuantityReview({id,token,role,refresh,status,reviewing}:{status:string;reviewing:(id?:number)=>void;id:number;token:string;role:string;refresh:()=>void}){
  const {t}=useLocale();
  const [data,set]=useState<any>();
  const [error,say]=useState('');
  const [busy,setBusy]=useState(false);
  const path='/complaints/'+id;
  useEffect(()=>{
    let active=true;
    const update=()=>apiRequest(path+'/quantity',{token}).then(d=>{if(active){set(d);reviewing(d.review?.state==="escalated"?id:undefined)}}).catch(()=>{});
    void update();
    const timer=setInterval(update,10000);
    return ()=>{active=false;clearInterval(timer)};
  },[path,token,reviewing,id]);
  const q=data?.review;
  if(!q?.state)return null;
  const supplier=role==='supplier',admin=role==='admin',matched=q.expected===q.proof&&q.proof===q.units;
  return <div className="rounded-xl bg-amber-50 p-3 grid gap-2 text-sm">
    <strong>{q.name} · {t(q.state)}</strong>
    <p>{t('Expected')} {q.expected} · {t('Retailer received')} {q.received}</p>
    {q.proof!=null&&<p>{t('Delivery proof')} {q.proof} · {q.driver_name}</p>}
    {q.units!=null&&<p>{t('Driver statement')} · {q.units} · {q.note}</p>}
    {q.evidence&&<p>{t('Supplier evidence')} · {q.evidence}</p>}
    {q.decision&&<p>{t('Decision reason')} · {q.decision}</p>}
    {q.state==='asked'&&<p>{t('Waiting for driver confirmation')}</p>}
    {q.state==='reported'&&!data.ready&&<p>{t('Wait for the driver to finish the handoff.')}</p>}
    {q.state==='answered'&&!matched&&<p>{t('Counts differ. Resolve the shortage with the shop.')}</p>}
    {(supplier&&status==="open"&&((q.state==='reported'&&data.ready)||(q.state==='answered'&&matched))||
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
        {q.state!=='reported'&&<label>{t('Evidence and reason')}<textarea className="w-full border rounded p-2" required name="reason" minLength={5} maxLength={600}/></label>}
        {supplier?<button className="service-secondary" disabled={busy} value={q.state==='reported'?'ask-driver':'escalate'}>
          {t(q.state==='reported'?'Ask driver to confirm count':'Escalate to Admin')}</button>:
          q.state==='verified'?<button disabled={busy} className="service-secondary" value="overturn">{t('Reverse penalty')}</button>:<>
          <p>{t('Check independent evidence. A driver statement alone is insufficient.')}</p>
          <button disabled={busy} value="dismiss" className="service-secondary">{t('Close without penalty')}</button>
          <button disabled={busy} value="verify" className="text-red-800 border rounded-lg p-2">{t('Verify false claim and deduct 50 points')}</button>
        </>}
      </form>}
    {error&&<p role="alert">{error}</p>}
  </div>
}
