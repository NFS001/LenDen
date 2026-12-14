import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, X } from 'lucide-react';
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

export function AccountBadge({role,token,email,shopId}:{role:string;token:string;email:string;shopId?:number}){
  const {t}=useLocale();
  const path=role==='driver'?'/driver/profile':'/account/profile';
  const [profile,setProfile]=useState<Profile>();
  const [file,setFile]=useState<File|null>(null);
  const [remove,setRemove]=useState(false);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    let live=true;
    apiRequest<Profile>(path,{token}).then(p=>{if(live)setProfile(p);}).catch(()=>{if(live)setError('Unable to load profile.');});
    return ()=>{live=false;};
  },[token,path]);
  const name=profile?.name || email;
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
    <button type="button" className="avatar" aria-label={t('Edit profile photo')} onClick={()=>{
      setRemove(false);setFile(null);if(profile)setError('');dialog.current?.showModal();
    }}>
      {photo?<img src={photo} alt={t('Profile photo')}/>:initials}
      <span><Camera size={13}/></span>
    </button>
    <strong>{name}</strong>
    <small>{t(role)}{profile?.business && profile.business!==name?' · '+profile.business:''}</small>
    {email!==name && <small>{email}</small>}
    {role==='retailer' && shopId && <small>{t('Shop ID')} · {shopCode(shopId)}</small>}
    {createPortal(<dialog className="profile-dialog" ref={dialog} aria-label={t('Edit profile photo')}>
      <div className="desk-heading"><h3>{name}</h3><button disabled={saving} onClick={()=>dialog.current?.close()} aria-label={t('Close')}><X size={18}/></button></div>
      <PhotoField existing={remove?null:photo} file={file} onChange={f=>{setFile(f);setRemove(!f);}}/>
      {remove && <p>{t('Your initials will appear instead.')}</p>}
      {error && <p role="alert">{t(error)}</p>}
      <button className="desk-primary" disabled={saving||(!file&&!remove)} onClick={save}>{t('Save changes')}</button>
    </dialog>,document.body)}
  </div>;
}
