import {useEffect,useState} from 'react';
import {apiRequest} from '../api';
export type User={id:number;name:string;email?:string;phone?:string;role:string;status:string;staff:boolean;owner?:number;area:string;active:boolean;suspended:boolean;permissions:string[]};
type Data={users:User[];queues:Record<string,number>;rights:Record<string,string[]>};
export const adminPages={overview:'Overview',accounts:'Users & permissions',verification:'Business applications',drivers:'Driver applications',complaints:'Complaints & disputes',finance:'Payments & inspections',audit:'Activity log'};
export function useAdministration(token:string|null,page:string){
  const [data,set]=useState<Data>();
  const [error,fail]=useState('');
  const [version,update]=useState(0);
  useEffect(()=>{
    if(!token)return;
    let active=true;
    function load(){apiRequest<Data>('/admin/accounts',{token}).then(r=>{if(active){set(r);fail('')}}).catch(e=>{if(active)fail(e.message)})}
    load();const timer=setInterval(load,25000);
    return ()=>{clearInterval(timer);active=false};
  },[token,page,version]);
  const users=data?.users||[];
  return {users,error,rights:data?.rights||{},reload:()=>update(v=>v+1),counts:{...data?.queues,
    drivers:users.filter(u=>u.role==='driver'&&u.status==='pending').length,
    verification:users.filter(u=>u.status==='needs_review').length} as Record<string,number>};
}
