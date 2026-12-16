import {PDFDocument} from 'pdf-lib';

// Draw after browser shaping so conjuncts and dependent Bengali vowels stay together.
export async function downloadBill(row:any,bn:boolean){
  const bill=row.invoice;
  const advance=!!row.advance;
  const label=(en:string,bangla:string)=>bn?bangla:en;
  const locale=bn?'bn-BD':'en-BD';
  const amount=(n:unknown)=>'৳ '+Number(n||0).toLocaleString(locale,{minimumFractionDigits:2,maximumFractionDigits:2});
  const date=(s:string)=>new Date(s).toLocaleDateString(locale,{timeZone:'Asia/Dhaka'});
  const family='InvoiceBengali';
  const face=await new FontFace(family,'url(/fonts/HindSiliguri-Regular.ttf)').load();
  document.fonts.add(face);
  const pdf=await PDFDocument.create();
  const canvas=document.createElement('canvas');canvas.width=1240;canvas.height=1754;
  const ctx=canvas.getContext('2d')!;
  let y=0;
  const draw=(s:string,x:number,size=29,end=false,max=1050)=>{
    ctx.font=size+'px '+family+', sans-serif';ctx.textAlign=end?'right':'left';ctx.fillText(s,x,y,max)
  };
  function header(){
    ctx.fillStyle='#fffdf7';ctx.fillRect(0,0,1240,1754);
    ctx.fillStyle='#164d38';y=112;draw('LenDen',76,57);draw((advance?label('Advance invoice','অগ্রিম বিল'):label('Invoice','চালান'))+' · '+bill.invoice_number,1164,36,true);
    y+=70;draw(bill.supplier_name+' → '+bill.retailer_name,76,34);
    y+=55;draw(label('Issued','ইস্যু')+' '+date(bill.issued_at)+'     '+(advance?row.advance.channel:Number(row.balance.outstanding)>0?label('Due','পরিশোধের শেষ তারিখ')+' '+(bill.due_date?date(bill.due_date):'—'):label('Paid in full','সম্পূর্ণ পরিশোধিত')),76);
    draw('ORD-'+String(row.id).padStart(5,'0'),1164,29,true);
    y+=72;
    draw(label('Product','পণ্য'),76);draw(advance?label('Packs','প্যাক'):label('Units','একক'),680,28,true);draw(label('Price / pack','প্যাকের দাম'),915,28,true);draw(label('Amount','পরিমাণ'),1164,28,true);
    y+=26;
  }
  async function flush(){
    y=1680;
    draw('LenDen · '+label('Order record','অর্ডারের বিবরণ'),76,26);
    draw(String(pdf.getPageCount()+1),1164,24,true);
    const img=await pdf.embedPng(canvas.toDataURL());
    pdf.addPage([595,842]).drawImage(img,{width:595,height:842,x:0,y:0})
  }
  header();
  for(const i of bill.items){
    if(y>1480){await flush();header()}
    ctx.fillStyle='#d7e0d0';ctx.fillRect(76,y,1088,2);ctx.fillStyle='#163c31';y+=52;
    draw(bn&&row.products[i.product_id]?.bn||i.product_name,76,31,false,495);
    draw(Number(i.received_units).toLocaleString(locale),680,29,true);
    draw(amount(i.unit_pack_price),915,29,true,218);draw(amount(i.line_total),1164,29,true,230);
    if(Number(i.list_pack_price)>Number(i.unit_pack_price)){
      y+=34;draw(label('Original','মূল দাম')+' '+amount(i.list_pack_price)+' → '+amount(i.unit_pack_price)+'   '+label('Discount','ছাড়')+' −'+amount(i.discount_amount),76,24,false,1050);
    }
    y+=40;draw(advance?i.pack_label:i.pack_label+' · '+Number(i.pack_size).toLocaleString(locale)+' '+label('units per pack','একক প্রতি প্যাক'),76,24,false,700);y+=28;
  }
  if(y>1000){await flush();header()}
  const refund=Number(row.balance.refunded||0);
  const paid=Number(bill.paid_amount)+Number(row.balance.simulation_paid||row.balance.cash_paid||0);
  for(const [title,value] of advance?[
    [label('Advance paid','অগ্রিম পরিশোধ'),paid],
    [label('Balance at payment','পেমেন্টের সময় বাকি'),row.balance.outstanding],
    [label('Order total','অর্ডারের মোট মূল্য'),bill.net_total]
  ]:[[label('Gross','মোট দাম'),bill.gross_amount],[label('Discount','ছাড়'),bill.discount_amount],
    [label('Returns','ফেরত'),bill.adjustment_total],[label('Corrections','সংশোধন'),bill.quantity_correction_total],
    [label('Invoice total','চালান মূল্য'),bill.net_total],[label('Refunded','ফেরত দেওয়া হয়েছে'),refund],[label('Net paid','নিট পরিশোধ'),paid-refund],[label('Balance due','বকেয়া'),row.balance.outstanding]]){
    if(!Number(value)&&![label('Balance due','বকেয়া'),label('Invoice total','চালান মূল্য')].includes(title))continue;
    if(y>1490){await flush();header()}
    y+=60;draw(title,76,32);draw((title===label('Discount','ছাড়')?'−':'')+amount(value),1164,32,true)
  }
  await flush();document.fonts.delete(face);
  const url=URL.createObjectURL(new Blob([new Uint8Array(await pdf.save())],{type:'application/pdf'}));
  const link=document.createElement('a');link.href=url;link.download=bill.invoice_number+(bn?'-bn':'-en')+'.pdf';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}


export function downloadAdvance(doc:any,bn:boolean){
  return downloadBill({
    advance:doc, id:doc.order_id, products:{}, balance:{outstanding:doc.due},
    invoice:{invoice_number:doc.number, supplier_name:doc.supplier, retailer_name:doc.shop,
      issued_at:doc.at, paid_amount:doc.paid, net_total:doc.total,
      items:doc.lines.map((line:any)=>({product_name:line.name,received_units:line.packs,pack_label:line.pack,
        list_pack_price:line.original,discount_amount:(Number(line.original)-Number(line.price))*line.packs,unit_pack_price:line.price,line_total:Number(line.price)*line.packs}))}
  },bn);
}
