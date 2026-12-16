import { PasswordField } from './PasswordField';
import { PhotoField } from './ProfilePhoto';
import { PinMap, type Pin } from './LocationMap';
import { useState, useEffect, type FormEvent } from 'react';
import { Route, Truck, UserPlus, FileDown, Check } from 'lucide-react';
import { apiRequest } from '../api';
import { useLocale } from '../locale';
import './fleet.css';

export type Driver = {id:number; name:string; vehicle:string; capacity:number; plate:string; status:string;
  active?:{area:string;order:number;stage:string;position?:{lat:number;lng:number;at:number}};
  expires:string; booked:string[]; available:boolean; sample:boolean; phone:string|null;activation:boolean; reason:string|null};
export type Suggestion = {area:string; date:string; packs:number; order_ids:number[]; estimated_km:number; driver_id:number};
export type Fleet = {drivers:Driver[]; routes:Suggestion[]; today:string};
type Application = Driver & {phone:string; licence:string; supplier:string};
const message = (e:unknown)=> e instanceof Error ? e.message : 'Try again.';
const digits = (s:string)=>s.replace(/[০-৯]/g,d=>String(d.charCodeAt(0)-2534));

export function DriverRegistration() {
  const {t}=useLocale();
  const [busy,setBusy]=useState(false);
  const [photo,setPhoto]=useState<File|null>(null);
  const [activation,setActivation]=useState(false);
  const [sent,setSent]=useState(false);
  const [error,setError]=useState('');
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    if(photo && !activation)data.set("profile_photo",photo);
    setBusy(true); setError('');
    try{
      if(activation) await apiRequest('/driver/activate',{method:'POST',body:JSON.stringify(Object.fromEntries(data))});
      else await apiRequest('/driver/register',{method:'POST',body:data});
      setSent(true);
    }catch(e){setError(message(e));}finally{setBusy(false);}
  }
  return <details className="fleet driver-join">
    <summary><UserPlus size={18}/>{t('Register as a driver')}</summary>
    {sent ? <p role="status">{t(activation?'Password saved. Sign in after approval.':'Application submitted. Your supplier can assign routes after admin approval.')}</p> :
      <form onSubmit={submit} className="fleet-fields">
        <p>{t('Use the invitation sent to your phone within 24 hours.')}</p>
        <label>{t('Invitation code')}<input name="invite" required maxLength={64} autoComplete="off"/></label>
        <PasswordField label={t('Password (min 12 chars)')} name="password" required minLength={12} maxLength={256} autoComplete="new-password"/>
        <button className="field-wide" type="button" onClick={()=>setActivation(!activation)}>{t(activation?'Register a new driver':'Already registered? Set your first password')}</button>
        {!activation && <>
        <PhotoField file={photo} onChange={setPhoto}/>
        <label>{t('Full name on licence')}<input name="name" required minLength={2} maxLength={80}/></label>
        <label>{t('Driving licence number')}<input name="licence" required minLength={4} maxLength={48}/></label>
        <label>{t('Licence expiry')}<input name="expires" type="date" required/></label>
        <label>{t('Vehicle type')}<select name="vehicle">{['Mini pickup','Pickup','Covered van','Truck'].map(v=><option key={v} value={v}>{t(v)}</option>)}</select></label>
        <label>{t('Registration plate')}<input name="plate" required minLength={4} maxLength={48}/></label>
        <label>{t('Capacity in packs')}<input name="capacity" type="number" min={1} max={100000} required/></label>
        <label className="field-wide">{t('Driving licence · PDF, JPEG or PNG up to 5 MB')}<input type="file" name="licence_file" required accept="application/pdf,image/jpeg,image/png"/></label></>}
        {error && <p role="alert">{t(error)}</p>}
        <button disabled={busy} className="fleet-primary field-wide">{t(activation?'Save password':'Submit for driver review')}</button>
      </form>}
  </details>;
}

export function FleetPanel({token,fleet,orders,onUse,refresh,showRoutes}:{
  token:string; fleet:Fleet; orders:(Pin & {order_id:number;retailer_name:string})[]; onUse:(route:Suggestion,d:Driver)=>void;
  refresh:()=>void; showRoutes:boolean;
}){
  const [incidents,record]=useState<any[]>([]);
  useEffect(()=>{let active=true;apiRequest('/supplier/driver-incidents',{token}).then(rows=>{if(active)record(rows)}).catch(()=>{});return ()=>{active=false}},[token]);
  const {t}=useLocale();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [code,setCode]=useState<{invite:string|null;activation:boolean}>();
  async function invite(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const phone=digits(String(new FormData(e.currentTarget).get('phone')));
    setBusy(true);setError('');setCode(undefined);
    try{
      setCode(await apiRequest('/supplier/drivers/invite',{token,method:'POST',body:JSON.stringify({phone})}));
      refresh();
    }catch(e){setError(message(e));}finally{setBusy(false);}
  }
  async function toggle(d:Driver){
    setBusy(true);setError('');
    try{
      await apiRequest('/supplier/drivers/'+d.id+'/availability',{token,method:'PUT',body:JSON.stringify({available:!d.available})});
      refresh();
    }catch(e){setError(message(e));}finally{setBusy(false);}
  }
  const names=new Map(orders.map(o=>[o.order_id,o.retailer_name]));
  return <section className="fleet fleet-tools">
    {showRoutes && <><div className="fleet-title"><h3><Route size={21}/>{t('Suggested routes')}</h3>
      <span>{orders.length===1?t('1 order ready'):t('{} orders ready',orders.length)}</span></div>
    <p>{t('Same area and day, within 5 km of the first shop. Review before assigning.')}</p>
    {!fleet.routes.length ?
      <p className="fleet-empty">{t(orders.length?'No match. Check dates, pins and available vehicle capacity.':'Accept orders to see route suggestions.')}</p> :
      <div className="fleet-routes">{fleet.routes.map(r=>{
        const d=fleet.drivers.find(x=>x.id===r.driver_id)!;
        const points=r.order_ids.flatMap(id=>orders.filter(o=>o.order_id===id && o.latitude!=null && o.longitude!=null));
        return <article className="route-card" key={r.order_ids[0]}>
          {points.length>0 && <div className="suggestion-map"><PinMap pin={null} route={points}/>
            <small>{t(points.length===1?'Shop entrance':'Shop stops · Straight-line estimate')}</small></div>}
          <div className="route-body">
          <div className="fleet-title"><strong>{r.area} · {r.date}</strong>{r.estimated_km>0 && <span>{t('Est. {} km',r.estimated_km)}</span>}</div>
          <p>{t('{} stops',r.order_ids.length)} · {t('Allow about {} min', Math.ceil(r.estimated_km/15*60+10*r.order_ids.length))}</p>
          <small>{t('Estimate at 15 km/h and 10 minutes per stop. Traffic and travel to the first stop excluded.')}</small>
          <ol>{r.order_ids.map(id=><li key={id}>{names.get(id)} <small>#{id}</small></li>)}</ol>
          <div className="fleet-vehicle"><Truck size={19}/><div><strong>{d.name}</strong>
            <p>{t(d.vehicle)} · {d.plate}</p></div></div>
          <div className="fleet-load"><progress max={d.capacity} value={r.packs}/>{t('{} of {} packs',r.packs,d.capacity)} · {Math.round(100*r.packs/d.capacity)}%</div>
          <button className="fleet-primary" disabled={r.order_ids.some(id=>!names.has(id))} onClick={()=>onUse(r,d)}>{t('Use suggestion')}</button>
        </div></article>;
      })}</div>}</>}
    <details open={!showRoutes}>
      <summary><Truck size={18}/>{t('Drivers & vehicles')} · {t('Invite driver')}</summary>
      <form onSubmit={invite} className="fleet-invite">
        <label>{t('Driver phone')}<input name="phone" type="tel" required maxLength={32} placeholder="01XXXXXXXXX"/></label>
        <button disabled={busy}><UserPlus size={16}/>{t('Invite driver')}</button>
      </form>
      {code && <div className="fleet-code" role="status">
        <p>{t(code.invite?'Open Driver login and choose Register as a driver.':'Invitation sent to the driver’s phone.')}</p>
        {code.invite && <code>{code.invite}</code>}
        {code.activation && <p>{t('Already registered? Set your first password')}</p>}
        <button onClick={()=>setCode(undefined)}>{t('Hide code')}</button>
      </div>}
      {error && <p role="alert">{t(error)}</p>}
      {fleet.drivers.map(d=><div key={d.id} className="fleet-person">
        {incidents.filter(r=>r.driver===d.id).map(r=><p key={r.order} className="text-amber-900">{t('Verified driver incident')} · {r.order} · {r.reason}</p>)}
        <div><strong>{d.name}</strong> {d.sample && <small>{d.phone}</small>}
          {d.vehicle && <p>{t(d.vehicle)} · {d.plate} · {d.capacity} {t('packs')}</p>}
          {d.status==='approved'&&<p className="font-semibold text-emerald-900">{t(!d.available?'Off duty':d.expires<fleet.today?'Expired':d.active?'On delivery':d.booked.includes(fleet.today)?'Booked today':'Available today')}</p>}
          {d.active&&<div>
            <p>{d.active.area} · {t(d.active.stage==='arrived'?'At the shop':'On the way')}</p>
            {d.active.position?<a className="underline" target="_blank" rel="noreferrer"
              href={`https://www.google.com/maps?q=${d.active.position.lat},${d.active.position.lng}`}>
              {t('Last shared location')} · {new Date(d.active.position.at*1000).toLocaleTimeString()} ↗</a>:<small>{t('No recent location shared')}</small>}
          </div>}
          {d.booked.length>0 && <p>{t('Booked')} · {d.booked.join(', ')}</p>}
          {d.reason && <p>{d.reason}</p>}
        </div>
        {d.activation && d.status==='approved' ? <span>{t('Invite again to set a password')}</span> : d.status==='approved' && d.expires>=fleet.today ?
          <button disabled={busy} onClick={()=>toggle(d)}>{t(d.available?'Mark off duty':'Make available')}</button>
          : <span>{t((d.status==='approved'||d.status==='expired')?'Expired':d.status==='pending'?'Needs review':d.status==='invited'?'Invited':'Rejected')}</span>}
      </div>)}
    </details>
  </section>;
}

export function DriverReviews({token}:{token:string}){
  const {t}=useLocale();
  const [items,setItems]=useState<Application[]>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  const [seen,setSeen]=useState<number[]>([]);
  useEffect(()=>{
    let active=true;
    apiRequest<Application[]>('/admin/drivers',{token}).then(rows=>{if(active)setItems(rows);})
      .catch(e=>{if(active)setError(message(e));});
    return ()=>{active=false;};
  },[token,revision]);
  async function download(id:number){
    setError('');
    try{
      const res=await fetch('/api/admin/drivers/'+id+'/licence',{headers:{Authorization:'Bearer '+token}});
      if(!res.ok)throw Error('Licence unavailable.');
      const file=await res.blob();
      const a=document.createElement('a');
      a.href=URL.createObjectURL(file);
      a.download='licence-'+id+(file.type==='application/pdf'?'.pdf':file.type==='image/png'?'.png':'.jpg');
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      setSeen(prev=>[...prev,id]);
    }catch(e){setError(message(e));}
  }
  async function decide(e:FormEvent<HTMLFormElement>,id:number){
    e.preventDefault();
    const approve=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='approve';
    const reason=new FormData(e.currentTarget).get('reason');
    setBusy(true);setError('');
    try{
      await apiRequest('/admin/drivers/'+id+'/review',{token,method:'POST',body:JSON.stringify({approve,reason})});
      setItems(rows=>rows?.filter(row=>row.id!==id));
    }catch(e){setError(message(e));}finally{setBusy(false);}
  }
  return <section className="fleet dispatch">
    <div className="fleet-title"><h3>{t('Driver applications')}</h3><button onClick={()=>{setError('');setRevision(n=>n+1);}}>{t('Refresh')}</button></div>
    {error && <p role="alert">{t(error)}</p>}
    {items?.length===0 && <p className="fleet-empty">{t('No drivers awaiting review')}</p>}
    <div className="fleet-routes">{items?.map(d=><article key={d.id}>
      <h3>{d.name}</h3><p>{d.supplier} · {d.phone}</p>
      <p>{t('Driving licence number')} · {d.licence}</p><p>{t('Licence expiry')} · {d.expires}</p>
      <p>{t(d.vehicle)} · {d.plate} · {d.capacity} {t('packs')}</p>
      <button onClick={()=>download(d.id)}><FileDown size={16}/>{t('Download licence')}</button>
      <form onSubmit={e=>decide(e,d.id)}>
        <label>{t('Rejection reason')}<input name="reason" maxLength={250}/></label>
        <div className="fleet-title"><button value="reject" disabled={busy}>{t('Reject')}</button>
          <button value="approve" disabled={busy || !seen.includes(d.id)} className="fleet-primary"><Check size={16}/>{t('Approve driver')}</button></div>
      </form>
    </article>)}</div>
  </section>;
}
