import {test,expect,type Page} from '@playwright/test';
test.use({baseURL:process.env.LENDEN_UI_URL||'http://127.0.0.1:5194',channel:process.env.LENDEN_BROWSER});
test.skip(process.env.LENDEN_CATALOGUE==='market','Requires isolated soda catalogue');

test('two missing products settle once and both accounts agree on the refund',async({page,request,browser})=>{
  test.setTimeout(70000);
  const password=process.env.LENDEN_DEMO_PASSWORD!;
  async function auth(role:string){
    const r=await request.post(role==='driver'?'/api/driver/login':'/api/auth/login',{data:role==='driver'?
      {phone:'01700000001',password}:{email:role+'-a@demo.lenden.invalid',password}});
    expect(r.ok()).toBeTruthy();
    return {Authorization:'Bearer '+(await r.json()).access_token};
  }
  async function login(p:Page,role:string){
    await p.goto(new URL('/login',process.env.LENDEN_UI_URL||'http://127.0.0.1:5194').href);
    await p.getByRole('button',{name:'Switch to English'}).click();
    await p.fill('#auth-email',role+'-a@demo.lenden.invalid');
    await p.fill('#auth-password',password);
    await p.locator('form button[type=submit]').click();
    await expect(p.locator('.workspace-nav')).toBeVisible();
  }
  const retailer=await auth('retailer'),supplier=await auth('supplier'),driver=await auth('driver');
  const items=[];
  for(const sku of ['DEMO-LIME','DEMO-ORANGE']){
    const data=await (await request.get('/api/catalogue/products?search='+sku,{headers:retailer})).json();
    items.push({product_id:data.items[0].id,quantity:2});
  }
  const order=(await (await request.post('/api/retailer/orders',{headers:retailer,data:{
    request_id:crypto.randomUUID(),payment_method:'online',items}})).json())[0];
  const id=order.id,ref='ORD-'+String(id).padStart(5,'0'),path='/orders/'+id;
  const day=new Date(Date.now()+86400000*18).toISOString().slice(0,10);
  await expect(await request.post('/api/supplier'+path+'/fulfilment',{headers:supplier,
    data:{items:order.items.map((i:any)=>({item_id:i.id,confirmed_packs:2})),expected_delivery:day}})).toBeOK();
  await expect(await request.post('/api/demo'+path+'/payments',{headers:retailer,data:{
    amount:429,channel:'Nagad',phase:'advance',outcome:'success',request_id:crypto.randomUUID()}})).toBeOK();
  await expect(await request.post('/api/supplier/delivery-plans',{headers:supplier,data:{
    driver_id:1,capacity_packs:4,area:'Dhaka',delivery_date:day,stops:[{order_id:id}]}})).toBeOK();
  const base='/api/driver'+path+'/delivery/';
  for(const stage of ['on_route','arrived'])await expect(await request.put(base+'status',{headers:driver,data:{stage}})).toBeOK();
  const otp=(await (await request.post('/api/retailer'+path+'/delivery/otp',{headers:retailer})).json()).code;
  await expect(await request.put(base+'proof',{headers:driver,data:{otp,recipient:'Store',quantities:order.items.map((i:any)=>({
    line_id:i.id,product_id:i.product_id,units:i.product_id===items[0].product_id?24:12}))}})).toBeOK();
  await login(page,'retailer');
  const sheet=page.locator('.order-sheet');
  async function open(){
    await page.locator('[data-page=orders]').click();
    await page.locator('.order-summary').filter({hasText:ref}).first().click();
    await expect(sheet).toBeVisible();
  }
  await open();
  await sheet.locator('.handoff summary').click();
  const lines=sheet.locator('.missing-items input');
  await expect(lines).toHaveCount(2);
  await lines.first().fill('2');await lines.last().fill('2');
  await sheet.locator('textarea[name=reason]').fill('Two missing from each pack');
  await sheet.getByRole('button',{name:'Send report'}).click();
  await expect(sheet).toContainText('Awaiting review');
  await page.keyboard.press('Escape');
  const seller=await browser.newPage();
  try{
    await login(seller,'supplier');
    for(const p of [seller,page]){
      await p.locator('[data-page=complaints]').click();
      await p.locator('.case-row').filter({hasText:ref}).first().click();
      const detail=p.locator('#complaint-detail');
      await expect(detail.locator('.count-list > div')).toHaveCount(2);
      if(p===seller){
        await detail.getByRole('button',{name:/Approve received quantity/}).click();
        await expect(detail).toContainText('Waiting for the shop');
      }else{
        await detail.getByRole('button',{name:/Confirm adjusted delivery/}).click();
        await expect(detail.getByRole('button',{name:/Confirm adjusted delivery/})).toHaveCount(0);
      }
    }
    await open();
    await expect(sheet).toContainText('51.50');
    page.once('dialog',d=>d.accept());
    const saved=page.waitForResponse(r=>r.url().endsWith('/refund-received')&&r.request().method()==='POST');
    await sheet.getByRole('button',{name:'Confirm refund received'}).click();
    expect((await saved).status()).toBe(200);
    await expect(sheet.locator('.order-steps li[data-done=true]').filter({hasText:'Refund received'})).toHaveCount(1);
    for(const headers of [retailer,supplier]){
      const summary=await (await request.get('/api'+path+'/summary',{headers})).json();
      expect(Number(summary.invoice.paid_amount)).toBe(377.5);
      expect(Number(summary.balance.outstanding)).toBe(0);
      expect(summary.adjustment.received_at).toBeTruthy();
    }
  }finally{await seller.close()}
});
