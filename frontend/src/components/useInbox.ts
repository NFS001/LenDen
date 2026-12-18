import {useEffect,useState} from 'react';
import {apiRequest} from '../api';
export type Notice={id:number;category:string;page:string;title:string;detail:string;level:string;order_id?:number;ref?:string;seen:boolean;at:string};
export type Feed={items:Notice[];badges:{page:string;priority:number;count:number}[];preferences:Record<string,boolean>;tasks:Record<string,number>;permissions:string[];staff:boolean};
export const categories:Record<string,string>={orders:'Orders',inventory:'Stock alerts',delivery:'Deliveries',payments:'Payments',complaints:'Complaints & returns',promotions:'Offers',security:'Account security'};
export const refresh=()=>window.dispatchEvent(new Event('inbox-refresh'));
let audio:AudioContext|undefined;
function sound(){
  if(!audio||audio.state!=='running')return;
  const tone=audio.createOscillator(), volume=audio.createGain();
  tone.connect(volume);volume.connect(audio.destination);tone.frequency.value=660;
  volume.gain.setValueAtTime(.035,audio.currentTime);
  volume.gain.exponentialRampToValueAtTime(.0001,audio.currentTime+.25);
  tone.start();tone.stop(audio.currentTime+.26);
}

export function enableSound(){
  if(!window.AudioContext)return;
  audio??=new AudioContext();
  void audio.resume().then(sound);
}

export function useInbox(token:string|null,page?:string){
  const [feed,setFeed]=useState<Feed>();
  const [owner,setOwner]=useState<string|null>(null);
  const [popup,setPopup]=useState<Notice>();
  useEffect(()=>{

    if(!token)return;
    const ctrl=new AbortController();
    let live=true,last:number|undefined,sequence=0;
    async function load(){
      if(document.hidden)return;
      const seq=++sequence;
      try{
        const data=await apiRequest<Feed>('/activity',{token});
        if(!live||seq!==sequence)return;
        setOwner(token);setFeed(data);
        const top=data.items[0];
        if(last!==undefined && top && top.id>last && !top.seen){
          setPopup(top);
          window.dispatchEvent(new Event('lenden-updated'));
          if(data.preferences.sound)sound();
        }
        last=top?.id||0;
      }catch(e:any){if(live&&e.status===401)window.dispatchEvent(new Event('session-expired'))}
    }
    async function stream(){
      try{
        const res=await fetch('/api/activity/stream',{headers:{Authorization:'Bearer '+token},signal:ctrl.signal});
        if(!res.ok||!res.body)return;
        const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
        while(live){
          const {value,done}=await reader.read();
          if(done)break;
          if(value)void load();
        }
      }catch{/* The periodic refresh covers offline or buffered streams. */}
      finally{if(live)retry=window.setTimeout(stream,4000)}
    }
    let retry=0;
    void load();void stream();
    const timer=window.setInterval(load,25000);
    document.addEventListener('visibilitychange',load);window.addEventListener('focus',load);window.addEventListener('inbox-refresh',load);
    window.addEventListener('lenden-finance',load);
    return ()=>{document.removeEventListener('visibilitychange',load);live=false;ctrl.abort();clearTimeout(retry);clearInterval(timer);window.removeEventListener('focus',load);window.removeEventListener('inbox-refresh',load);window.removeEventListener('lenden-finance',load)};
  },[token]);
  useEffect(()=>{if(popup){const timer=window.setTimeout(()=>setPopup(undefined),5000);return ()=>clearTimeout(timer)}},[popup]);
  const latestId=feed?.items[0]?.id;
  const unread=owner===token && feed?.badges.find(b=>b.page===page)?.count;
  useEffect(()=>{
    if(!page||!token||!unread)return;
    let live=true;
    function mark(){
      if(document.hidden||!live)return;
      void apiRequest('/activity/read',{token,method:'PUT',body:JSON.stringify({page,seen:true})})
        .then(result=>{
            if(live && result.changed){
              window.dispatchEvent(new CustomEvent('section-read',{detail:page}));
              refresh();
            }
          }).catch(()=>{/* Retry on next inbox refresh. */});
    }
    mark();
    document.addEventListener('visibilitychange',mark);
    return ()=>{live=false;document.removeEventListener('visibilitychange',mark)};
  },[page,token,unread,latestId]);
  return {feed:token===owner?feed:undefined,popup:token===owner?popup:undefined,setPopup};
}
