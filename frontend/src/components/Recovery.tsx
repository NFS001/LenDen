import {useRef,useState} from 'react';
import {KeyRound} from 'lucide-react';
import {apiRequest} from '../api';
import {useLocale} from '../locale';
import {PasswordField} from './PasswordField';

export function Recovery({token,driver=false,initial=''}:{token?:string;driver?:boolean;initial?:string}){
  const {t}=useLocale();
  const dialog=useRef<HTMLDialogElement>(null);
  const [message,say]=useState(''),[key,store]=useState(''),[busy,wait]=useState(false);
  const [open,show]=useState(false);
  const [sent,at]=useState(0);
  const title=t(token?'Recovery key':'Forgot password?');
  return <>
    <button type="button" title={title} aria-label={title} className={token?'language':'recover-link'}
      onClick={()=>{say('');show(true);dialog.current?.showModal()}}>{token?<KeyRound size={16}/>:title}</button>
    <dialog ref={dialog} className="recover-dialog" aria-label={title} onClose={()=>{store('');show(false)}}>
      {open&&<form className="grid gap-4" onSubmit={async e=>{
        e.preventDefault();
        const form=new FormData(e.currentTarget);
        const action=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
        wait(true);say('');
        try{
          if(token){
            const result=await apiRequest((driver?'/driver':'/account')+'/recovery-key',{method:'POST',token});
            store(result.key);return;
          }
          const id={driver,identifier:form.get('identifier')};
          if(action==='code'){
            if(!id.identifier)return say('Enter your registered email or phone.');
            if(Date.now()-sent<60000)return say('Wait one minute before requesting another code.');
            const r=await apiRequest('/auth/recovery',{method:'POST',body:JSON.stringify(id)});
            if(r.configured)at(Date.now());
            say(r.configured?'If the account exists, the code will arrive shortly. It expires in 10 minutes.':'Delivery is unavailable. Use your saved recovery key or contact your administrator.');
          }else{
            if(form.get('password')!==form.get('repeat'))return say('Passwords must match.');
            await apiRequest('/auth/reset-password',{method:'POST',body:JSON.stringify({...id,code:form.get('code'),password:form.get('password')})});
            dialog.current?.querySelector('form')?.reset();say('Password updated. Close and sign in again.');
          }
        }catch(err:any){say(err.message)}finally{wait(false)}
      }}>
        <div className="flex justify-between items-center"><strong>{title}</strong><button type="button" onClick={()=>dialog.current?.close()}>{t('Close')} ×</button></div>
        {token?<><p>{t('Store this single-use key privately. Creating a key replaces your previous one.')}</p>
          {key?<code className="break-all select-all">{key}</code>:<button className="service-secondary" disabled={busy}>{t('Create recovery key')}</button>}</>:<>
          <label>{t(driver?'Driver phone':'Email')}<input required type={driver?'tel':'email'} name="identifier" defaultValue={initial}/></label>
          <button type="submit" formNoValidate value="code" disabled={busy} className="service-secondary">{t('Send verification code')}</button>
          <label>{t('Code or saved recovery key')}<input required name="code" autoComplete="one-time-code"/></label>
          <PasswordField required name="password" minLength={12} maxLength={128} autoComplete="new-password" label={t('New password (12+ characters)')}/>
          <PasswordField required name="repeat" autoComplete="new-password" label={t('Confirm new password')}/>
          <button className="fleet-primary" value="reset" disabled={busy}>{t('Reset password')}</button></>}
        {message&&<p role="status">{t(message)}</p>}
      </form>}
    </dialog>
  </>
}
