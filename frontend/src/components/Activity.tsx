import {useEffect,useRef,useState} from 'react';
import {Bell,CheckCheck,X,ChevronRight,Settings2} from 'lucide-react';
import {apiRequest} from '../api';
import {useLocale} from '../locale';
import './activity.css';

import {categories,refresh,enableSound,type Notice,type Feed,useInbox} from './useInbox';

export function Bubble({feed,page,count=0}:{feed?:Feed;page:string;count?:number}){
  const {t}=useLocale();
  const group=feed?.badges.find(b=>b.page===page);
  const task=count;
  const n=Math.max(task,group?.count||0);
  const priority=Math.max(group?.priority||1,task?(page==='finance'||page==='audit'?3:2):1);
  return n?<span className="count-dot" aria-hidden="true" data-priority={priority} title={t(task?'Outstanding actions or unread updates':'Unread updates')}>{n>99?'99+':n}</span>:null;
}

export function NoticeSettings({token}:{token:string}){
  const [values,setValues]=useState<Record<string,boolean>>();
  const [err,error]=useState('');
  const {t}=useLocale();
  useEffect(()=>{apiRequest<Feed>('/activity',{token}).then(r=>setValues(r.preferences)).catch(e=>error(e.message))},[token]);
  async function toggle(key:string,value:boolean){
    if(key==='sound'&&value&&window.AudioContext){
      enableSound();
    }
    try{setValues(await apiRequest('/activity/preferences',{token,method:'PUT',body:JSON.stringify({[key]:value})}));refresh();error('')}
    catch(e:any){error(e.message)}
  }
  return <div className="notice-settings">
    {values&&Object.entries({...categories,sound:'Notification sound'}).map(([k,label])=><label key={k}>
      {t(label)}<input type="checkbox" role="switch" checked={values[k]??(k!=='sound')} disabled={k==='security'} onChange={e=>toggle(k,e.target.checked)}/>
    </label>)}
    <small>{t('Account security updates stay on.')}</small>
    {err&&<p role="alert">{err}</p>}
  </div>;
}

export function Inbox({token,inbox,go}:{token:string;inbox:ReturnType<typeof useInbox>;go:(n:Notice)=>void}){
  const {feed,popup,setPopup}=inbox;
  const dialog=useRef<HTMLDialogElement>(null);
  const [mode,view]=useState<'latest'|'all'|'settings'>('latest');
  const [filter,choose]=useState('');
  const [query,search]=useState('');
  const [date,day]=useState('');
  const [older,extend]=useState<Notice[]>([]);
  const [end,finish]=useState(false);
  const [err,error]=useState('');
  const {t,lang}=useLocale();
  const all=mode==='all';
  const count=feed?.badges.reduce((n,g)=>n+g.count,0)||0;
  const items=feed?.items||[];
  const list=[...items,...older.filter(a=>!items.some(n=>n.id===a.id))];
  const visible=all?list.filter(n=>(!filter||(filter==='unread'?!n.seen:filter==='action'?n.level!=='info'&&!n.seen:n.category===filter))&&
    (!date||new Date(Date.parse(n.at)+21600000).toISOString().startsWith(date))&&
    (t(n.title)+' '+n.detail).toLowerCase().includes(query.toLowerCase())):items.slice(0,5);
  useEffect(()=>{
    const sync=(event:Event)=>{
      const page=(event as CustomEvent<string>).detail;
      extend(old=>old.map(item=>item.page===page?{...item,seen:true}:item));
    };
    window.addEventListener('section-read',sync);
    return ()=>window.removeEventListener('section-read',sync);
  },[]);
  async function mark(id?:number,seen=true){
    try{await apiRequest('/activity/read',{method:'PUT',token,body:JSON.stringify({id,seen})});
      extend(old=>old.map(n=>!id||n.id===id?{...n,seen}:n));refresh();error('');
    }catch(e:any){error(e.message)}
  }
  function open(n:Notice){
    if(!n.seen)void mark(n.id);
    setPopup(undefined);dialog.current?.close();go(n);
  }
  async function more(){
    try{const data=await apiRequest<Feed>('/activity?before='+list.at(-1)?.id,{token});extend([...older,...data.items]);finish(data.items.length<100)}
    catch(e:any){error(e.message)}
  }
  return <>
    <button aria-haspopup="dialog" className="bell-launch" aria-label={t('Notifications')} title={t('Notifications')} onClick={()=>{
      view('latest');choose('');search('');day('');extend([]);finish(false);setPopup(undefined);dialog.current?.showModal();
    }}><Bell size={19}/>{count>0&&<b>{count>99?'99+':count}</b>}</button>
    {popup&&<div role="status" className="notice-toast"><button onClick={()=>open(popup)}><b>{t(popup.title)}</b><small>{popup.detail}</small></button><button aria-label={t('Close')} onClick={()=>setPopup(undefined)}><X size={16}/></button></div>}
    <dialog className="notice-dialog" aria-labelledby="inbox-heading" ref={dialog} data-mode={mode} onClick={e=>{if(e.target===dialog.current)dialog.current.close()}}>
      <div><header><h2 id="inbox-heading">{t(all?'Activity centre':mode==='latest'?'Notifications':'Notification settings')}</h2>
        <button aria-label={t(mode==='settings'?'Back to notifications':'Notification settings')} aria-pressed={mode==='settings'} onClick={()=>view(mode==='settings'?'latest':'settings')}><Settings2 size={18}/></button>
        <button aria-label={t('Close')} onClick={()=>dialog.current?.close()}><X size={18}/></button></header>
        {mode==='settings'?<NoticeSettings token={token}/>:<>
          <div className="notice-actions"><span role="status">{count} {t('unread')}</span><button disabled={!count} onClick={()=>mark()}><CheckCheck size={16}/>{t('Mark all as read')}</button></div>
          {all&&<div className="notice-filters"><input type="search" aria-label={t('Search notifications')} placeholder={t('Search notifications')} value={query} onChange={e=>search(e.target.value)}/>
            <select value={filter} aria-label={t('Filter notifications')} onChange={e=>choose(e.target.value)}>
              {Object.entries({'':'All activity',unread:'Unread',action:'Action required',...categories}).map(([k,v])=><option key={k} value={k}>{t(v)}</option>)}
            </select><input type="date" aria-label={t('Date')} value={date} onChange={e=>day(e.target.value)}/></div>}
          {!visible.length&&<p className="notice-empty">{t('No notifications to show')}</p>}
          {visible.map(n=><article key={n.id} data-seen={n.seen} data-level={n.level}>
            <button onClick={()=>open(n)}><b>{t(n.title)}</b><span>{n.detail}</span>
              <small>{t(categories[n.category])} · {new Date(n.at).toLocaleString(lang==='bn'?'bn-BD':'en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Dhaka'})}</small>
            </button>
            <button className="mark-notice" title={t(n.seen?'Mark unread':'Mark read')} aria-label={t(n.seen?'Mark unread':'Mark read')} onClick={()=>mark(n.id,!n.seen)}><i/></button>
          </article>)}
          {err&&<p role="alert">{err}</p>}
          {!all?<button className="notice-more" onClick={()=>view('all')}>{t('View all notifications')}<ChevronRight size={16}/></button>:
            !end&&items.length===100&&<button className="notice-more" onClick={more}>{t('Load older activity')}</button>}
        </>}
      </div>
    </dialog>
  </>;
}
