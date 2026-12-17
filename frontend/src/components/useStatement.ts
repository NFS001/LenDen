import {watchFinance} from './financeRefresh';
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
    const stop = watchFinance(refresh);
    return ()=>{active=false;stop()}
  },[token]);
  return statement
}
