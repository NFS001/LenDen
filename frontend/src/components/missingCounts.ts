export type ProductChoice={key:string;label:string};
export function productsFor(order:any):ProductChoice[]{
  return (order?.items||[]).flatMap((i:any)=>[
    ...(i.confirmed_packs?[{key:i.id+':'+i.product_id,label:i.product_name}]:[]),
    ...(i.replacement?.status==='approved'?[{key:i.id+':'+i.replacement.product_id,label:i.replacement.product_name}]:[])
  ]);
}

export function missingItems(form:FormData){
  return Array.from(form.entries()).flatMap(([name,value])=>{
    if(!name.startsWith('missing:')||!Number(value))return [];
    const [,line_id,product_id]=name.split(':').map(Number);
    return [{line_id,product_id,missing:Number(value)}];
  });
}
