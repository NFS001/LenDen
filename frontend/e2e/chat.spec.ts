import {test,expect} from '@playwright/test';

test.use({channel:process.env.LENDEN_BROWSER});
for(const role of ['retailer','supplier','driver']){
  test(role+' delivery group messages and close',async({page})=>{
    await page.addInitScript(role=>localStorage.setItem('lenden_token','fixture.'+btoa(JSON.stringify({role,sub:'1'}))+'.fixture'),role);
    let closed=false,read=0;
    const room={thread:'one',order_id:42,supplier:'PRAN',driver:'Driver One',retailer:'Shop One',stage:'arrived',
      latitude:23.75,longitude:90.4,position:{lat:23.76,lng:90.41,at:Date.now()/1000}};
    const messages=[{id:1,role:'driver',event:'arrived',body:'Driver has arrived',sent_at:new Date().toISOString()}];
    await page.route('**/api/**',route=>{
      const path=new URL(route.request().url()).pathname;
      if(path.endsWith('/delivery/messages')){
        if(route.request().method()==='GET')return route.fulfill({json:{items:closed?[]:[{...room,latest:messages.length,unread:messages.length-read}]}});
        const data=route.request().postDataJSON();
        read=Math.max(read,data.read);
        if(data.body)messages.push({id:messages.length+1,role,event:'',body:data.body,sent_at:new Date().toISOString()});
        return route.fulfill({json:{messages,presence:[]}});
      }
      const json=path.endsWith('/summary')?{method:'cod',can_message_driver:true,driver_phone:'+8801700000000',collect:'120',delivery:{stage:'arrived'},cash:{}}:
        path.endsWith('/status')?{verified:true,id:1}:path.endsWith('/profile')?{name:'Test'}:
        path.startsWith('/api/driver/')?[]:path.endsWith('/filters')?{brands:[],suppliers:[],categories:[],service_areas:[]}:
        {items:[],history:[],badges:[],unread:0,total:0};
      return route.fulfill({json});
    });
    await page.goto(process.env.LENDEN_UI_URL||'http://127.0.0.1:5194');
    await expect(page.locator('[data-page=messages] .chat-count').first()).toHaveText('1');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('lenden-order',{detail:{id:42}})));
    if(role!=='driver')await expect(page.locator('.order-sheet .trip-map.leaflet-container')).toBeVisible();
    await page.locator('.order-sheet .message-driver').click();
    await expect(page.locator('.dispatch-log [data-kind=event]')).toBeVisible();
    await page.locator('.dispatch-chat form input').fill('At the gate');
    await page.locator('.dispatch-chat form button').click();
    await expect(page.locator('.dispatch-log')).toContainText('At the gate');
    await expect.poll(()=>read).toBe(2);
    closed=true;
    await page.evaluate(()=>window.dispatchEvent(new Event('delivery-refresh')));
    await expect(page.locator('.dispatch-log')).toHaveCount(0);
  });
}

test('driver starts a leg, shares GPS and stops it on mobile',async({page,context})=>{
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({latitude:23.74,longitude:90.38,accuracy:10});
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>localStorage.setItem('lenden_token','fixture.'+btoa(JSON.stringify({role:'driver',sub:'1'}))+'.fixture'));
  let stage='not_dispatched';
  let receipt='in_transit';
  const fixes:unknown[]=[];
  await page.route('**/api/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith('/delivery/status'))stage=req.postDataJSON().stage;
    if(path.endsWith('/delivery/location'))fixes.push(req.postDataJSON());
    const stop={order_id:42,latitude:23.75,longitude:90.4,sequence:1,allocated_items:[],delivery_stage:stage,retailer_name:'Shop One',receipt_state:receipt};
    const json=path.endsWith('/routes')?[{id:1,count:1,completed:0}]:
      path.endsWith('/routes/1')?{plan_id:1,stops:[stop]}:
      path.endsWith('/delivery/messages')?{items:[{...stop,stage,unread:0}]}:
      path.endsWith('/profile')?{name:'Driver One'}:[];
    return route.fulfill({json});
  });
  await page.goto(process.env.LENDEN_UI_URL||'http://127.0.0.1:5194');
  await page.locator('#drop-42 .driver-actions button').first().click();
  await expect.poll(()=>stage).toBe('on_route');
  await expect.poll(()=>fixes[0]).toMatchObject({lat:23.74,lng:90.38});
  await page.locator('.trip-share button').first().click();
  await expect.poll(()=>fixes.at(-1)).toBeNull();
  stage='delivered_in_inspection';
  receipt='ready';
  const stop=page.locator('#drop-42');
  await expect(stop.getByText(/^(Delivered · awaiting confirmation|পৌঁছেছে · প্রাপ্তি নিশ্চিত করা বাকি)$/)).toBeVisible({timeout:10000});
  receipt='confirmed';
  await expect(stop.getByText(/^(Delivered|সরবরাহ হয়েছে)$/)).toBeVisible({timeout:10000});
  await expect(stop).not.toContainText('inspection');
});
