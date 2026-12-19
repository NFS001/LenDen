import {expect,test} from '@playwright/test';

test.use({channel:process.env.LENDEN_BROWSER});
for(const [role,home] of [['retailer','catalogue'],['supplier','incoming'],['driver','delivery']]){
  test(role+' logo opens home and cash defaults are correct',async({page})=>{
    await page.addInitScript(role=>localStorage.setItem('lenden_token','fixture.'+btoa(JSON.stringify({role,sub:'1'}))+'.fixture'),role);
    let settled=false;
    await page.route('**/api/**',route=>{
      const path=new URL(route.request().url()).pathname;
      const json=path.endsWith('/summary')?{method:'cod',can_message_driver:!settled,driver_phone:role==='driver'?null:'+8801700000000',collect:'240.50',delivery:{stage:settled?'delivered_in_inspection':'arrived'},
        cash:settled?{matched:true,settled:true}:role==='supplier'?{matched:true,driver:'100',retailer:'100'}:{},confirmed:role==='supplier'}:
        path.endsWith('/status')?{verified:true,id:1}:path.endsWith('/profile')?{name:'Test'}:
        path.startsWith('/api/driver/')?[]:path.endsWith('/filters')?{brands:[],suppliers:[],categories:[],service_areas:[]}:
        {items:[],history:[],badges:[],unread:0,total:0};
      return route.fulfill({json});
    });
    await page.goto((process.env.LENDEN_UI_URL||'http://127.0.0.1:5194')+(role==='driver'?'':'#verification'));
    const selected=(key:string)=>page.locator('[data-page='+key+'][aria-current=page]').first();
    if(role!=='driver')await expect(selected('verification')).toBeVisible();
    await page.locator('button.wordmark').click({timeout:3500});
    await expect(selected(home)).toHaveCount(1);
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('lenden-order',{detail:{id:1}})));
    if(role!=='driver'){
      await expect(page.locator('.driver-contact a').first()).toHaveAttribute('href','tel:+8801700000000');
      await expect(page.locator('.driver-contact a').last()).toHaveAttribute('href','sms:+8801700000000');
    }
    const field=page.locator('#cash-record input[name=amount]');
    await expect(field).toHaveValue(role==='supplier'?'100.00':'240.50');
    if(role!=='driver'){
      settled=true;
      await page.evaluate(()=>window.dispatchEvent(new Event('lenden-updated')));
      await expect(page.locator('.driver-contact a[href^="sms:"]')).toHaveCount(0);
      await expect(page.locator('.driver-contact a[href^="tel:"]')).toBeVisible();
      if(role==='supplier')return;
      settled=false;
      await page.evaluate(()=>window.dispatchEvent(new Event('lenden-updated')));
      await expect(field).toBeVisible();
    }
    const check=page.locator('#cash-record input[type=checkbox]');
    await field.fill('150.25');
    await expect(check).toBeChecked();
    await check.uncheck();
    await expect(field).toHaveValue('240.50');
    await check.check();
    await expect(field).toBeFocused();
    for(const width of [390,1280]){
      await page.setViewportSize({width,height:800});
      const box=await check.boundingBox();
      const label=await page.locator('.partial-cash span').boundingBox();
      expect(label!.x).toBeGreaterThan(box!.x+box!.width);
      expect(Math.abs(label!.y+label!.height/2-box!.y-box!.height/2)).toBeLessThan(2);
    }
  });
}

test('admin login is separate and uses the admin endpoint',async({page})=>{
  const url=process.env.LENDEN_UI_URL||'http://127.0.0.1:5194';
  await page.goto(url);
  await expect(page.locator('#auth-email')).toBeVisible();
  await expect(page.locator('a[href*="/admin/login"]')).toHaveCount(0);
  await page.goto(new URL('/admin/login',url).href);
  await expect(page.locator('.admin-entry #auth-email')).toBeVisible();
  await expect(page.locator('.auth-links')).toHaveCount(0);
  await page.route('**/api/auth/admin/login',route=>route.fulfill({status:401,json:{detail:'Invalid credentials'}}));
  await page.fill('#auth-email','admin@example.invalid');
  await page.fill('#auth-password','wrong-password');
  const sent=page.waitForRequest('**/api/auth/admin/login');
  await page.click('form button[type=submit]');
  await sent;
  await expect(page.locator('#auth-error')).toBeVisible();
});
