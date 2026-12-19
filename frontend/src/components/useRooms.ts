import {createContext,useEffect,useState} from 'react';
import {apiRequest} from '../api';
export type Room={late?:boolean;thread:string;order_id:number;driver:string;retailer:string;supplier:string;stage:string;latest:number;unread:number;
 latitude:number;longitude:number;position?:{lat:number;lng:number;at:number;accuracy?:number}};
type Feed={items:Room[];topic?:string};
export const refresh=()=>window.dispatchEvent(new Event('delivery-refresh'));
export const Rooms=createContext<Room[]>([]);
export function useRooms(token:string|null,role:string){
 const [feed,set]=useState<Feed>({items:[]});
 const path=(role==='driver'?'/driver':'')+'/delivery/messages';
 useEffect(()=>{
   let live=true,loading=false,queued=false;
   queueMicrotask(()=>{if(live)set({items:[]})});
   if(!token)return;
   const sync=async()=>{
     if(!live||document.hidden)return;
     if(loading){queued=true;return}
     loading=true;
     try{
       const result=await apiRequest<Feed>(path,{token});
       if(live)set({items:Array.isArray(result.items)?result.items:[],topic:result.topic});
     }catch{if(live)set({items:[]})}finally{loading=false;if(queued){queued=false;void sync()}}
   };
   void sync();
   const timer=setInterval(sync,12000);
   window.addEventListener('lenden-updated',sync);
   window.addEventListener('delivery-refresh',sync);
   window.addEventListener('focus',sync);
   document.addEventListener('visibilitychange',sync);
   return ()=>{live=false;clearInterval(timer);window.removeEventListener('lenden-updated',sync);window.removeEventListener('delivery-refresh',sync);
     window.removeEventListener('focus',sync);document.removeEventListener('visibilitychange',sync)};
 },[token,path]);
 useEffect(()=>{
   const topic=feed.topic;
   if(!topic||!token)return;
   let stopped=false,close=()=>{};
   void import('@supabase/realtime-js').then(({RealtimeClient})=>{
     if(stopped)return;
     const client=new RealtimeClient('wss://fbzelesjtpmahaaeiwvb.supabase.co/realtime/v1',
       {params:{apikey:'sb_publishable_YOjZ3yiPQLdYYIoO-T_GnA_CFn5nJ3b' }});
     client.channel(topic).on('broadcast',{event:'refresh'},()=>refresh()).subscribe(state=>{
       if(state==='SUBSCRIBED')refresh();
     });
     close=()=>{void client.disconnect()};
   }).catch(()=>{});
   return ()=>{stopped=true;close()};
 },[token,feed.topic]);
 return {feed,path};
}
