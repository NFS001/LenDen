import {lazy,Suspense} from 'react';
const RetailerPermissions=lazy(()=>import('./AnalyticsHeatmapTab').then(m=>({default:m.RetailerPermissions})));
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {OrderLink} from './OrderSheet';
import {money} from './orderTools';
import { Camera, X, ShieldCheck, AlertTriangle, CircleAlert } from 'lucide-react';
import { apiRequest } from '../api';
import { useLocale } from '../locale';
import { shopCode } from './shopCode';
import { encodePhoto } from './workspaceTools';

type Profile = {name:string;business:string|null;photo:string|null};

export function PhotoField({file,onChange,existing}:{file:File|null;onChange:(file:File|null)=>void;existing?:string|null}){
  const {t}=useLocale();
  const preview=useRef<HTMLImageElement>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!file||!preview.current)return;
    const url=URL.createObjectURL(file);
    preview.current.src=url;
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  const src=file || existing;
  return <div className="photo-field">
    {src?<img ref={preview} key={file?"preview":"existing"} src={file?undefined:existing??undefined} alt={t('Photo preview')}/>:<span><Camera size={21}/></span>}
    <div><strong>{t('Profile photo (optional)')}</strong>
      <p>{t('JPEG, PNG or WebP · up to 5 MB')}</p>
      <label className="photo-upload">{t(src?'Replace photo':'Choose photo')}
        <input type="file" className="sr-only" aria-label={t('Profile photo')} accept="image/jpeg,image/png,image/webp"
          onChange={e=>{
            const selected=e.target.files?.[0];
            e.target.value='';
            if(!selected)return;
            if(!['image/jpeg','image/png','image/webp'].includes(selected.type)|| !selected.size || selected.size>5242880){
              setError('Choose a JPEG, PNG or WebP image up to 5 MB.');return;
            }
            setError('');onChange(selected);
          }}/>
      </label>
      {src && <button className="photo-remove" type="button" onClick={()=>{setError('');onChange(null);}}>{t('Remove photo')}</button>}
      {error && <p role="alert">{t(error)}</p>}
    </div>
  </div>;
}

import {NoticeSettings} from './Activity';
export function AccountBadge({role,token,email,shopId}:{role:string;token:string;email:string;shopId?:number}){
  const {t,lang}=useLocale();
  const path=role==='driver'?'/driver/profile':'/account/profile';
  const [score,setScore]=useState<Record<string,any>>();
  const level=score?.restricted||score?.serious||score?.serious_receipt_warning||score?.rating<60||score?.warning==='Seriously overdue'?'red':
    score?.overdue>0||score?.rating<90||score?.warning==='Due soon'?'amber':'green';
  const Indicator=level==='red'?CircleAlert:level==='amber'?AlertTriangle:ShieldCheck;
  const flag=score?.warning==='Due soon'||score?.overdue>0?score?.warning:role==='supplier'?(level==='green'?'Good standing':level==='amber'?'Caution':'High risk'):score?.flag;
  useEffect(()=>{
    if(!['retailer','supplier'].includes(role))return;
    let active=true;
    const load=()=>apiRequest('/account/standing',{token}).then(data=>{if(active)setScore(data)}).catch(()=>{});
    void load();
    window.addEventListener('lenden-finance',load);window.addEventListener('focus',load);
    return ()=>{active=false;window.removeEventListener('lenden-finance',load);window.removeEventListener('focus',load)};
  },[token,role]);
  const [profile,setProfile]=useState<Profile>();
  const [file,setFile]=useState<File|null>(null);
  const [remove,setRemove]=useState(false);
  const [error,setError]=useState('');
  const [settings,setSettings]=useState(false);
  const [sharing,setSharing]=useState(false);
  const [saving,setSaving]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    let live=true;
    apiRequest<Profile>(path,{token}).then(p=>{if(live)setProfile(p);}).catch(()=>{if(live)setError('Unable to load profile.');});
    return ()=>{live=false;};
  },[token,path]);
  const name=profile?.name || (email.includes("@demo.")?t(role):email);
  const initials=name.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase();
  const photo=profile?.photo?'data:image/jpeg;base64,'+profile.photo:null;
  async function save(){
    setSaving(true);setError('');
    try{
      const data={photo:file?await encodePhoto(file):null};
      setProfile(await apiRequest<Profile>(path,{token,method:'PUT',body:JSON.stringify(data)}));
      setFile(null);dialog.current?.close();
    }catch(e){setError(e instanceof Error?e.message:'Try again.');}finally{setSaving(false);}
  }
  return <div className="nav-account account-badge">
    <button type="button" className="avatar" data-supplier={role==="supplier"} aria-label={t('Edit profile photo')} onClick={()=>{
      setRemove(false);setFile(null);if(profile)setError('');dialog.current?.showModal();
    }}>
      {photo?<img src={photo} alt={t('Profile photo')}/>:initials}
      <span><Camera size={13}/></span>
    </button>
    <button aria-haspopup="dialog" className="profile-name" type="button" onClick={()=>{setFile(null);setRemove(false);dialog.current?.showModal()}}>
      {name}{score && <span className="credit-tag" data-level={level}><Indicator size={15} aria-hidden/>{t(flag)} · {score.rating}/100</span>}</button>
    {role!=='supplier' && role!=='retailer' && <small>{t(role)}</small>}
    {email!==name && !email.includes("@demo.") && !email.endsWith("@lenden.test") && <small>{email}</small>}
    {role==='retailer' && shopId && <small>{t('Shop ID')} · {shopCode(shopId)}</small>}
    {createPortal(<dialog className="profile-dialog" ref={dialog} aria-label={t('Edit profile photo')}>
      <div className="desk-heading"><h3>{name}</h3><button disabled={saving} onClick={()=>dialog.current?.close()} aria-label={t('Close')}><X size={18}/></button></div>
      {score && <div className="account-score" data-level={level}>
        <div className="standing-head">
          <Indicator size={25} aria-hidden/>
          <div><strong>{t(role==='retailer'?'Credit standing':'Delivery standing')}</strong>
          <p>{t(flag)}{score.warning!==flag && role==='retailer'?' · '+t(score.warning):''}</p></div>
          <b>{score.rating}<small>/100</small></b>
        </div>
        <meter min="0" max="100" value={score.rating} aria-label={t('Account rating')}/>
        {role==='supplier' && level!=='green' && <p>{t(score.warning)}</p>}
        {role==='retailer' && <>
          <dl className="standing-balances">
            <div><dt>{t('Outstanding')}</dt><dd>{money(score.due,lang==='bn')}</dd></div>
            <div><dt>{t('Overdue')}</dt><dd data-late={Number(score.overdue)>0}>{money(score.overdue,lang==='bn')}</dd></div>
          </dl>
          {score.restricted && <p>{t('Credit paused. Prepayment and cash on delivery are available.')}</p>}
          {score.history.map((r:any)=><p key={r.order+'-'+r.invoice}><OrderLink id={r.order}>{t(r.invoice)}</OrderLink> · {r.days>0&&<>{r.days} {t('days late')} · </>}{r.points}</p>)}
          <small>{t('On-time payments')} · {score.streak}/5 · {t('Earn up to 10 points. Late payments count for 180 days.')}</small>
        </>}
      </div>}
      {['supplier','retailer'].includes(role)&&<details className="privacy-settings" onToggle={e=>setSettings(e.currentTarget.open)}>
        <summary>{t('Notification settings')}</summary>
        {settings&&<NoticeSettings token={token}/>}
      </details>}
      {role==='retailer' && shopId && <details className="privacy-settings" onToggle={e=>setSharing(e.currentTarget.open)}>
        <summary>{t('Privacy & Data Sharing')}</summary>
        {sharing && <Suspense fallback={<p>{t("Loading…")}</p>}><RetailerPermissions token={token}/></Suspense>}
      </details>}
      <PhotoField existing={remove?null:photo} file={file} onChange={f=>{setFile(f);setRemove(!f);}}/>
      {remove && <p>{t('Your initials will appear instead.')}</p>}
      {error && <p role="alert">{t(error)}</p>}
      <button className="desk-primary" disabled={saving||(!file&&!remove)} onClick={save}>{t('Save changes')}</button>
    </dialog>,document.body)}
  </div>;
}
