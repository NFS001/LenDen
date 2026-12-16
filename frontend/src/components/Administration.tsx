import {useLocale} from '../locale';
import {useEffect,useState} from 'react';
import {ArrowRight,ShieldCheck,Download,RefreshCw} from 'lucide-react';
import {apiRequest} from '../api';
import {downloadCsv} from './workspaceTools';

type Row=Record<string,any>;
import {type User,adminPages,useAdministration} from './useAdministration';
const pretty=(s:string)=>s.replaceAll('_',' ').replace(/^./,v=>v.toUpperCase());
const when=(s:string,lang:string)=>new Date(s).toLocaleString(lang==='bn'?'bn-BD':'en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Dhaka'});
const key=(u:User)=>(u.role==='driver'?'driver':'business')+'/'+u.id;
const display=(v:unknown)=>v==null?'—':typeof v==='object'?JSON.stringify(v):String(v);
function Events({token,preview=false,refresh,users}:{users:User[];token:string;preview?:boolean;refresh:()=>void}){
  const {t,lang}=useLocale();
  const [category,setCategory]=useState('');
  const [rows,set]=useState<Row[]>([]);
  const [q,search]=useState('');
  const [flags,filter]=useState(false);
  const [err,fail]=useState('');
  const [version,reload]=useState(0);
  const [more,hasMore]=useState(false);
  const path='/admin/activity?q='+encodeURIComponent(q)+'&flagged='+flags+'&limit='+(preview&&!category&&!q?5:100);
  useEffect(()=>{
    let active=true;
    const timer=setTimeout(()=>apiRequest<Row[]>(path,{token}).then(list=>{if(active){set(list);hasMore(list.length===100);fail('')}}).catch(e=>{if(active)fail(e.message)}),150);
    return ()=>{active=false;clearTimeout(timer)};
  },[token,path,version]);
  async function loadNext(){
    try{const list=await apiRequest<Row[]>(path+'&before='+rows.at(-1)?.id,{token});set([...rows,...list]);hasMore(list.length===100)}
    catch(e:any){fail(e.message)}
  }
  async function review(id:number,reason:string){
    try{await apiRequest('/admin/activity/'+id+'/review',{token,method:'POST',body:JSON.stringify({reason})});refresh();reload(v=>v+1)}
    catch(e:any){fail(e.message)}
  }
  const shown=rows.filter(r=>{
    const finance=/payment|cash|invoice|settlement|ledger|refund/i.test(r.action+' '+r.subject);
    const login=/sign(ed)?[ -]?in|login/i.test(r.action);
    return !category||(category==='finance'?finance:category==='login'?login:!finance&&!login);
  });
  return <section className="admin-card">
    <header><h3>{t(preview?'Recent activity':'Activity log')}</h3><button onClick={()=>reload(v=>v+1)}><RefreshCw size={15}/>{t('Refresh')}</button></header>
    <div className="admin-tools">
      <select value={category} onChange={e=>setCategory(e.target.value)} aria-label={t('Activity type')}>
        <option value="">{t('All activity')}</option><option value="finance">{t('Financial activity')}</option>
        <option value="login">{t('Sign-ins')}</option><option value="other">{t('Other changes')}</option>
      </select><input type="search" aria-label={t('Search person, action or record')} placeholder={t('Search person, action or record')} value={q} onChange={e=>search(e.target.value)}/>
      <button aria-pressed={flags} onClick={()=>filter(!flags)}>{t('Needs review')}</button>
      {!preview&&<button disabled={!shown.length} onClick={()=>downloadCsv('activity',shown.map(r=>({Time:r.at,Actor:r.actor_name,Account:r.actor,Action:r.action,Record:r.subject,Changes:JSON.stringify(r.changes),Flag:r.flag,Review:r.review})))}><Download size={15}/>{t('Export shown')}</button>
    }</div>
    {err&&<p role="alert">{err}</p>}
    {!shown.length&&<p>{t('No matching activity.')}</p>}
    {(preview?shown.slice(0,5):shown).map(r=><details key={r.id} className="audit-row">
      <summary><b>{t(r.action)} {r.flag&&!r.review&&<em>{t('Review')}</em>}</b><span>{r.actor_name} · {String(r.subject).replace(/^Business (\d+)$/, (subject,id)=>{const business=users.find(u=>u.id===Number(id)&&u.role!=='driver');return business?business.name+' · '+subject:subject})}</span><time>{when(r.at,lang)}</time></summary>
      <p>{t('Recorded by')} {r.actor_name} · {r.actor} · {t('Event')} {r.id}</p>
      {Object.entries(r.changes).map(([field,value])=><p key={field}><b>{t(pretty(field))}</b> {Array.isArray(value)?value.map(display).join(' → '):display(value)}</p>)}
      {r.flag&&<p><strong>{r.flag}</strong></p>}
      {r.review?<p>{t('Reviewed by admin')} {r.reviewer} · {r.review}</p>:r.flag&&!preview&&
        <form className="admin-tools" onSubmit={e=>{e.preventDefault();void review(r.id,String(new FormData(e.currentTarget).get('reason')))}}><input name="reason" required minLength={3} maxLength={250} aria-label={t('Review findings')} placeholder={t('Review findings')}/><button>{t('Complete review')}</button></form>}
    </details>)}
    {!preview&&more&&<button onClick={loadNext}>{t('Load older activity')}</button>}
  </section>;
}

function Manage({user,token,admin,close}:{user:User;token:string;admin:ReturnType<typeof useAdministration>;close:()=>void}){
  const {t,lang}=useLocale();
  const [reason,explain]=useState('');
  const [rights,grant]=useState(user.permissions);
  const [mode,choose]=useState('');
  const [err,fail]=useState('');
  const [detail,show]=useState<Row>();
  const [busy,wait]=useState(false);
  const labels:Record<string,string>={permissions:'Save permissions',suspend:'Suspend account',reinstate:'Reinstate account',revoke:'Sign out everywhere'};
  useEffect(()=>{let live=true;apiRequest('/admin/accounts/'+key(user),{token}).then(r=>{if(live)show(r)}).catch(e=>{if(live)fail(e.message)});return ()=>{live=false}},[token,user]);
  async function apply(){
    wait(true);
    try{await apiRequest('/admin/accounts/'+key(user),{token,method:'POST',body:JSON.stringify({action:mode,reason,permissions:rights})});admin.reload();close()}
    catch(e:any){fail(e.message)}finally{wait(false)}
  }
  return <section className="admin-card manage">
    <header><h3>{t('Manage account')}</h3><button onClick={close}>{t('Close')}</button></header>
    {detail?.photo&&<img src={'data:image/jpeg;base64,'+detail.photo} alt="" width="58"/>}
    <h3>{user.name}</h3>
    <p>{t(pretty(user.role))} {user.staff?t('staff'):''} · {t(user.suspended?'Suspended':pretty(user.status))} · {user.area}</p>
    <p>{user.email} {user.phone}</p>
    {user.owner&&<p>{t('Business')} · {admin.users.find(u=>u.id===user.owner&&u.role!=='driver')?.name}</p>}
    {detail&&<><p>{detail.rating!=null&&<>{t('Standing')} · {detail.rating}/100 · {detail.warning}</>}</p>
      <p>{t('{} related complaints',detail.cases)}</p>
      <details><summary>{t('Recent account activity')}</summary>{detail.events.map((r:Row)=><p key={r.id}>{t(r.action)} · {when(r.at,lang)}</p>)}</details></>}
    {user.staff&&<fieldset><legend>{t('Staff permissions')}</legend>
      {(admin.rights[user.role]||[]).map(v=><label key={v}><input type="checkbox" checked={rights.includes(v)}
        onChange={e=>grant(e.target.checked?[...rights,v]:rights.filter(a=>a!==v))}/>{t(pretty(v))}</label>)}
    </fieldset>}
    <div className="admin-tools">{[...(user.staff?['permissions']:[]),'revoke',user.suspended?'reinstate':'suspend'].map(v=>
      <button key={v} aria-pressed={mode===v} onClick={()=>choose(v)}>{t(labels[v])}</button>)}</div>
    {mode&&<form onSubmit={e=>{e.preventDefault();void apply()}}>
      <label>{t('Reason for this action')}<textarea required minLength={3} maxLength={250} value={reason} onChange={e=>explain(e.target.value)}/></label>
      <p>{t('This signs out the account and any linked sessions.')}</p>
      <button className="admin-confirm" disabled={busy||reason.trim().length<3}>{t('Confirm')} · {t(labels[mode])}</button>
    </form>}
    {err&&<p role="alert">{err}</p>}
  </section>
}

export function Administration({page,token,admin,go}:{page:string;token:string;admin:ReturnType<typeof useAdministration>;go:(page:keyof typeof adminPages)=>void}){
  const [selected,select]=useState<User>();
  const {t}=useLocale();
  const [term,search]=useState('');
  const [role,filter]=useState('');
  const roles=['retailer','supplier','driver','agent'];
  const users=admin.users.filter(u=>(!role||u.role===role)&&[u.name,u.email,u.phone,u.area].join(' ').toLowerCase().includes(term.toLowerCase().trim()));
  return <div className="admin-centre">
    <h2>{t(page==='overview'?'Administration':page==='accounts'?'Users & permissions':'Review activity')}</h2>
    {admin.error&&<p role="alert">{admin.error}</p>}
    {page==='overview'&&<>
      <div className="admin-tiles">{roles.slice(0,3).map(v=><button key={v} onClick={()=>{filter(v);go('accounts')}}><span>{t(pretty(v)+'s')}</span><strong>{admin.users.filter(u=>u.role===v&&!u.staff).length}</strong></button>)}</div>
      <section className="admin-card"><h3>{t('Pending actions')}</h3>
        {admin.users.length>0&&!Object.values(admin.counts).some(Boolean)&&<p className="all-clear">✓ {t('All review queues are clear.')}</p>}
        {(['verification','drivers','complaints','finance','audit'] as const).map(v=><button className="admin-task" key={v} onClick={()=>go(v)}>
          <span>{t(v==='audit'?'Flagged activity':v==='finance'?'Cash discrepancies':adminPages[v])}</span>
          <b data-urgent={!!admin.counts[v]}>{admin.counts[v]||0}</b><ArrowRight size={17}/></button>)}
      </section></>}
    {page==='accounts'?<div className="account-columns"><section className="admin-card">
      <div className="admin-tools"><input type="search" value={term} onChange={e=>search(e.target.value)} aria-label={t('Name, email, phone or area')} placeholder={t('Name, email, phone or area')}/>
        <select aria-label={t('Account type')} value={role} onChange={e=>filter(e.target.value)}><option value="">{t('All roles')}</option>{roles.map(r=><option key={r} value={r}>{t(pretty(r))}</option>)}</select></div>
      <p>{t('{} accounts',users.length)}</p>
      <div className="account-list">{!users.length&&<p role="status">{t('No matching accounts')}</p>}{users.map(u=><button key={key(u)} onClick={()=>select(u)} aria-pressed={selected&&key(selected)===key(u)}>
        <span><b>{u.name}</b><small>{t(pretty(u.role))} {u.staff?t('staff'):''} · {u.email||u.phone}</small></span>
        <em data-warn={u.suspended||!u.active||u.status!=='approved'}>{t(u.suspended?'Suspended':!u.active?'Inactive':pretty(u.status))}</em></button>)}</div>
    </section>
      {selected?<Manage key={key(selected)} token={token} admin={admin} user={selected} close={()=>select(undefined)}/>:<section className="admin-card"><ShieldCheck/><h3>{t('Select an account')}</h3><p>{t('Review its activity and manage access.')}</p></section>}
    </div>:<Events users={admin.users} token={token} key={page} preview={page==='overview'} refresh={admin.reload}/>}
  </div>
}
