import {useContext,useEffect,useRef,useState} from 'react';
import {MessageSquare,Send} from 'lucide-react';
import {apiRequest} from '../api';
import {useLocale} from '../locale';
import {code} from './orderTools';
import './deliveryChat.css';

import {Rooms,refresh,type Room} from './useRooms';
type Person='driver'|'supplier'|'retailer';
type Message={role:Person;id:number;body:string;event?:string;sent_at:string};
type Thread={messages:Message[];presence:{role:Person;typing:boolean}[];photos?:Record<string,string>};
export function ChatButton({id,open}:{id:number;open:()=>void}){
 const {t}=useLocale();
 const room=useContext(Rooms).find(r=>r.order_id===id);
 return <button type="button" className="message-driver" onClick={()=>{refresh();open()}}><MessageSquare size={17}/>{t('Message')}
   {!!room?.unread&&<b>{room.unread}</b>}</button>;
}

export function Messages({token,path,role,initial}:{token:string;path:string;role:string;initial?:string}){
 const {t}=useLocale();
 const rooms=useContext(Rooms);
 const [id,choose]=useState(Number(initial));
 const room=rooms.find(r=>r.order_id===id);
 return <section className="dispatch-chat">
   <h1>{t('Messages')}</h1>
   {!rooms.length?<p>{t('No active delivery chats')}</p>:<>
   <nav aria-label={t('Messages')}>{rooms.map(r=><button type="button" key={r.order_id} aria-pressed={r===room} onClick={()=>choose(r.order_id)}>
     {code(r.order_id)} · {role==='retailer'?r.supplier:r.retailer} {!!r.unread&&<b>{r.unread}</b>}
   </button>)}</nav>
   {room?<ThreadView key={room.thread} {...{room,role,path,token}}/>:<p>{t('Select a delivery to chat')}</p>}
   </>}
 </section>
}

function ThreadView({room,token,path,role}:{room:Room;token:string;path:string;role:string}){
 const {t,lang}=useLocale();
 const [thread,set]=useState<Thread>({messages:[],presence:[]});
 const [draft,write]=useState(''),[busy,wait]=useState(false),[error,say]=useState('');
 const last=useRef(0),typing=useRef(-3000),request=useRef(crypto.randomUUID()),list=useRef<HTMLDivElement>(null);
 const order=room.order_id;
 const loaded=useRef(false);
 const [tick,bump]=useState(0);
 useEffect(()=>{
   let live=true,loading=false;
   const update=async()=>{
     if(!live||loading||document.hidden)return;
     loading=true;
     try{
       const data=await apiRequest<Thread>(path,{token,method:'POST',body:JSON.stringify({order,thread:room.thread,read:last.current,photos:!loaded.current})});
       if(!live)return;
       loaded.current=true;
       set(prev=>({...data,photos:data.photos||prev.photos}));
       const latest=data.messages.at(-1)?.id||0;
       if(latest>last.current&&!document.hidden){
         await apiRequest(path,{token,method:'POST',body:JSON.stringify({order,thread:room.thread,read:latest})});
         last.current=Math.max(last.current,latest);
         refresh();
       }
     }catch{if(live){set({messages:[],presence:[]})}}finally{loading=false}
   };
   void update();
   const timer=setInterval(update,6000);
   window.addEventListener('delivery-refresh',update);
   document.addEventListener('visibilitychange',update);
   return ()=>{live=false;clearInterval(timer);window.removeEventListener('delivery-refresh',update);document.removeEventListener('visibilitychange',update)};
 },[order,path,token,tick,room.latest,room.thread]);
 useEffect(()=>{if(list.current)list.current.scrollTop=list.current.scrollHeight},[thread.messages.length]);
 function change(value:string,now=0){
   write(value);request.current=crypto.randomUUID();
   if(value&&now-typing.current>2500){
     typing.current=now;
     void apiRequest(path,{token,method:'POST',body:JSON.stringify({order,thread:room.thread,typing:true,read:last.current})}).catch(()=>{});
   }
 }
 async function send(){
   if(!draft.trim()||busy)return;
   wait(true);say('');
   try{
     await apiRequest(path,{token,method:'POST',body:JSON.stringify({order,thread:room.thread,body:draft,request_id:request.current,read:last.current})});
     change('');bump(i=>i+1);refresh();
   }catch{say(t('Message not sent. Try again.'))}finally{wait(false)}
 }
 const people:Person[]=['retailer','supplier','driver'];
 return <article>
   <header>{people.map(p=><span key={p}>{thread.photos?.[p]&&<img src={'data:image/jpeg;base64,'+thread.photos[p]} alt=""/>}
     {room[p]} · {t(p)} {thread.presence.some(u=>u.role===p)&&<strong>{t('Online')}</strong>}</span>)}</header>
   <div className="dispatch-log" ref={list} role="log">
     {!thread.messages.length&&<p>{t('Send a message about this delivery')}</p>}
     {thread.messages.map(m=><div key={m.id} data-kind={m.event?'event':m.role===role?'mine':'other'}>
       <small>{room[m.role]} · {new Date(m.sent_at).toLocaleTimeString(lang==='bn'?'bn-BD':'en-GB',{hour:'2-digit',minute:'2-digit'})}</small>
       <p>{m.event?t(m.body):m.body}</p></div>)}
   </div>
   {thread.presence.filter(u=>u.typing).map(u=><small key={u.role}>{room[u.role]} {t('is typing…')}</small>)}
   <nav>{["I'm outside","Call me","Coming"].map(q=><button key={q} disabled={busy} onClick={()=>change(t(q))}>{t(q)}</button>)}</nav>
   {error&&<p role="alert">{error}</p>}
   <form onSubmit={e=>{e.preventDefault();void send()}}>
     <input aria-label={t('Message')} maxLength={600} placeholder={t('Type a message')} disabled={busy} value={draft} onChange={e=>change(e.target.value,e.timeStamp)}/>
     <button disabled={busy||!draft.trim()} aria-label={t('Send')}><Send size={19}/></button>
   </form>
 </article>
}
