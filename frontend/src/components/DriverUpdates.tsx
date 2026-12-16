import {useEffect,useState} from 'react';
import {apiRequest} from '../api';
import {useLocale} from '../locale';
import {code} from './orderTools';

export function DriverUpdates({token,order}:{token:string;order?:number}){
  const {t}=useLocale();
  const [checks,setChecks]=useState<any[]>([]);
  const [sharing,setSharing]=useState(false);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let alive=true;
    const poll=()=>apiRequest('/driver/quantity-checks',{token}).then(rows=>{if(alive)setChecks(rows)}).catch(()=>{});
    void poll();
    const timer=setInterval(poll,15000);
    return ()=>{alive=false;clearInterval(timer)};
  },[token]);
  useEffect(()=>{
    if(!sharing||!order)return;
    let alive=true;
    const path='/driver/orders/'+order+'/delivery/location';
    const stop=()=>{if(alive){setError('Location unavailable');setSharing(false)}};
    const publish=()=>{
      if(!navigator.geolocation)return stop();
      navigator.geolocation.getCurrentPosition(position=>{
        if(alive)void apiRequest(path,{token,method:'PUT',body:JSON.stringify({
          lat:position.coords.latitude,lng:position.coords.longitude
        })}).catch(stop);
      },stop,{timeout:12000,maximumAge:10000});
    };
    publish();
    const timer=setInterval(publish,30000);
    return ()=>{alive=false;clearInterval(timer);void apiRequest(path,{token,method:'PUT',body:'null'}).catch(()=>{})};
  },[order,sharing,token]);
  return <>
    {order&&<div className="rounded-xl border p-3 bg-white text-sm">
      <button className="service-secondary" onClick={()=>{setError('');setSharing(!sharing)}}>
        {t(sharing?'Stop sharing location':'Share location with supplier')}
      </button>
      <p>{t('Only during this delivery. Location updates every 30 seconds while this screen stays open.')}</p>
    </div>}
    {error&&<p role="alert">{t(error)}</p>}
    {checks.map(c=><form key={c.case} className="grid gap-2 bg-amber-50 p-4 rounded-lg text-sm" onSubmit={async e=>{
      e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);setError('');
      try{
        await apiRequest('/driver/quantity-checks/'+c.case,{token,method:'POST',body:JSON.stringify({
          units:Number(f.get('units')),note:f.get('note')
        })});
        setChecks(prev=>prev.filter(row=>row.case!==c.case));
      }catch(e:any){setError(t(e.message))}finally{setBusy(false)}
    }}>
      <strong>{t('Delivery count requested')} · {code(c.order)} · {c.name}</strong>
      <label>{t('How many units did you hand over?')} <input className="border rounded p-2" type="number" required name="units" min={0}/></label>
      <input className="border rounded p-2" required minLength={3} maxLength={500} name="note" placeholder={t('Describe the handoff')}/>
      <button disabled={busy} className="fleet-primary">{t('Send statement')}</button>
    </form>)}
  </>
}
