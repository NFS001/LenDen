import {useContext,useEffect,useRef,useState} from 'react';
import {Rooms,type Room} from './useRooms';
import {useLocale} from '../locale';
import {apiRequest} from '../api';
import {code} from './orderTools';
import type {Map as MapType, LayerGroup} from 'leaflet';

export function ShareTrip({token}:{token:string}){
 const rooms=useContext(Rooms);
 const {t}=useLocale();
 const [selected,choose]=useState(0),[error,say]=useState(false);
 const active=rooms.filter(r=>['on_route','arrived'].includes(r.stage));
 const ids=active.map(r=>r.order_id).join(',');
 useEffect(()=>{
   function start(e:Event){choose((e as CustomEvent).detail);say(false)}
   window.addEventListener('start-trip',start);
   const end=(e:Event)=>choose(current=>current===(e as CustomEvent).detail?0:current);
   window.addEventListener('end-trip',end);
   return ()=>{window.removeEventListener('start-trip',start);window.removeEventListener('end-trip',end)};
 },[]);
 useEffect(()=>{
   if(!selected)return;
   let live=true,pending=false;
   const path='/driver/orders/'+selected+'/delivery/location';
   const stop=()=>{if(live){say(true);choose(0)}};
   const update=()=>{
     if(!navigator.geolocation)return stop();
     if(pending)return;
     pending=true;
     navigator.geolocation.getCurrentPosition(pos=>{
       if(!live)return;
       void apiRequest(path,{token,method:'PUT',body:JSON.stringify({lat:pos.coords.latitude,lng:pos.coords.longitude,accuracy:pos.coords.accuracy})})
         .catch(stop).finally(()=>{pending=false});
     },stop,{timeout:10000,maximumAge:5000,enableHighAccuracy:true});
   };
   update();
   const timer=setInterval(update,12000);
   return ()=>{live=false;clearInterval(timer);void apiRequest(path,{token,method:'PUT',body:'null'}).catch(()=>{})};
 },[selected,token]);
 useEffect(()=>{
   if(!selected||ids.split(',').includes(String(selected)))return;
   const timer=setTimeout(()=>choose(0),14000);
   return ()=>clearTimeout(timer);
 },[selected,ids]);
 if(!active.length&&!selected)return null;
 return <section className="trip-share">
   {selected?<button onClick={()=>choose(0)}>{t('Stop sharing location')} · {code(selected)}</button>:
     active.map(r=><button key={r.order_id} onClick={()=>{choose(r.order_id);say(false)}}>{t('Share location')} · {code(r.order_id)}</button>)}
   <small>{t('Only the supplier and this shop can track this stop. Keep LenDen open.')}</small>
   {error&&<p role="alert">{t('Location unavailable')}</p>}
 </section>
}

function distance(r:Room){
 const pos=r.position!;
 return Math.hypot((pos.lat-r.latitude)*111,(pos.lng-r.longitude)*111*Math.cos(pos.lat*Math.PI/180));
}
export function LiveDelivery({order,fleet=false}:{order?:number;fleet?:boolean}){
 const rooms=useContext(Rooms);
 const active=rooms.filter(r=>(!order||r.order_id===order)&&['on_route','arrived'].includes(r.stage));
 const live=active.filter(r=>r.position);
 const {t}=useLocale();
 const div=useRef<HTMLDivElement>(null);
 const map=useRef<MapType|null>(null);
 const layer=useRef<LayerGroup|null>(null);
 const [ready,setReady]=useState(false);
 const [selected,pick]=useState(0);
 const visible=live.length>0;
 const points=JSON.stringify(live.map(r=>[r.order_id,r.position!.lat,r.position!.lng,r.latitude,r.longitude,r.driver]));
 useEffect(()=>{
   if(!visible||!div.current)return;
   let mounted=true;
   void Promise.all([import('leaflet'),import('leaflet/dist/leaflet.css')]).then(([L])=>{
     if(!mounted||!div.current)return;
     const m=map.current=L.map(div.current,{scrollWheelZoom:false});
     L.tileLayer(import.meta.env.VITE_MAP_TILE_URL||'https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap contributors',maxZoom:19}).addTo(m);
     layer.current=L.layerGroup().addTo(m);setReady(true);
   });
   return ()=>{mounted=false;map.current?.remove();map.current=null;layer.current=null;setReady(false)};
 },[visible]);
 useEffect(()=>{
   if(!ready)return;
   void import('leaflet').then(L=>{
     const m=map.current,g=layer.current;if(!m||!g)return;
     g.clearLayers();
     const bounds=L.latLngBounds([]);
     const rows=JSON.parse(points) as [number,number,number,number,number,string][];
     const focused=rows.some(r=>r[0]===selected);
     for(const [id,x,y,a,b,name] of rows){
       const label=document.createElement('span');label.textContent=name+' · '+code(id);
       L.circleMarker([x,y],{radius:10,color:'white',fillColor:'#11543e',fillOpacity:1}).bindTooltip(label).on('click',()=>pick(id)).addTo(g);
       L.circleMarker([a,b],{radius:7,color:'#994b10',fillColor:'#ffbf44',fillOpacity:1}).bindTooltip(code(id)).addTo(g);
       if(!focused||selected===id)bounds.extend([x,y]).extend([a,b]);
     }
     if(bounds.isValid())m.fitBounds(bounds,{padding:[24,24],maxZoom:16});
   });
 },[points,selected,ready]);
 if(!active.length)return null;
 return <section className="live-trip">
   <strong>{t(fleet?'Live fleet':'Track delivery')}</strong>
   {visible&&<><div ref={div} className="trip-map"/><small>{t('Approximate time at 15 km/h, excluding traffic')}</small><small>{t('Green · Driver  /  Amber · Shop')}</small></>}
   {active.map(r=>{
     const pos=r.position,km=pos?distance(r):0;
     return <div key={r.order_id}>
       <button disabled={!pos} aria-pressed={selected===r.order_id} onClick={()=>pick(selected===r.order_id?0:r.order_id)}>{r.driver} · {code(r.order_id)} · {r.retailer}</button>
       {r.late&&<strong className="block text-amber-800">{t('Past scheduled delivery date')}</strong>}
       <small>{!pos?t('Waiting for a fresh location'):r.stage==='arrived'?t('Driver has arrived'):
         km.toFixed(1)+' '+t('km direct')+' · '+t('Estimated')+' '+Math.max(1,Math.ceil(km*4))+' '+t('min')}</small>
       {pos&&<small>{t('Updated')} {new Date(pos.at*1000).toLocaleTimeString()} {pos.accuracy!=null?' ±'+Math.round(pos.accuracy)+' m':''}</small>}
     </div>;
   })}
 </section>
}
