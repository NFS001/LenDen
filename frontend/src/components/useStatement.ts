import {useEffect,useState} from 'react';
import {apiRequest} from '../api';
type Row=Record<string,any>;
export function useStatement(token:string){
  const [statement,set]=useState<Row>();
  useEffect(()=>{
    let active=true,waiting=false;
    async function refresh(){
      if(waiting||document.hidden)return;
      waiting=true;
      try{
        const next=await apiRequest('/ledger/business/statement',{token});
        if(active)set(next)
      }catch{if(active)set({error:true})}finally{waiting=false}
    }
    void refresh();
    const timer=setInterval(refresh,20000);
    for(const name of ['lenden-finance','focus'])window.addEventListener(name,refresh);
    return ()=>{active=false;clearInterval(timer);for(const name of ['lenden-finance','focus'])window.removeEventListener(name,refresh)}
  },[token]);
  return statement
}
