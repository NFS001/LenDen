export const code=(id:number|string,prefix='ORD')=>prefix+'-'+String(id).padStart(5,'0');
export function openSummary(id:number|string,invoice=false){window.dispatchEvent(new CustomEvent('lenden-order',{detail:{id,invoice}}))}
export const methods:Record<string,string>={online:'Pay in full online',cod:'Cash on delivery',advance_cod:'Advance + cash on delivery',advance_credit:'Advance + credit',credit:'Full credit',flex:'Existing order'};
export function money(n:unknown,bn=false){return '৳'+Number(n||0).toLocaleString(bn?'bn-BD':'en-BD',{minimumFractionDigits:2,maximumFractionDigits:2})}
