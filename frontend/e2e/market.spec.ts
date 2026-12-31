import {expect,test} from '@playwright/test';

test.use({baseURL:process.env.LENDEN_UI_URL || 'http://127.0.0.1:5194',channel:process.env.LENDEN_BROWSER});
test.skip(process.env.LENDEN_CATALOGUE!=='market','Requires isolated grocery database');

test('brand profiles, photos and retailer stock entry',async ({page,request})=>{
  const password=process.env.LENDEN_DEMO_PASSWORD!;
  for(const alias of ['pran','unilever','fresh','aci','square','teer','nestle','akij','bombay','ispahani','bashundhara']){
    const auth=await request.post('/api/auth/login',{data:{email:alias+'@lenden.test',password}});
    expect(auth.ok()).toBeTruthy();
    const profile=await request.get('/api/account/profile',{headers:{Authorization:'Bearer '+(await auth.json()).access_token}});
    const {name,photo}=await profile.json();
    expect(name).not.toMatch(/demo|supplier/i);
    expect(photo).toMatch(/^\/9j/);
  }
  await page.setViewportSize({width:390,height:760});
  await page.goto('/login');
  const press=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await press('Switch to English');
  await page.locator('#auth-email').fill('rahman@lenden.test');
  await page.locator('#auth-password').fill(password);
  await page.locator('form button[type=submit]').click();
  await press('Quick stock');
  const dialog=page.locator('dialog.quick-stock');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Barcode',{exact:true})).toBeEnabled();
  // Exercise the actual camera decoder using a rendered EAN-13 symbol.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d')!;
      const stream = canvas.captureStream(20);
      const timer = setInterval(() => {
        if (!stream.active) return clearInterval(timer);
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = 'black';
        const bars = "10100011010100111010111101111010001001011001101010100001010000101000010111010010000101100110101";
        [...bars].forEach((bit, i) => { if (bit === '1') ctx.fillRect(130 + 4*i, 60, 4, 240); });
      }, 50);
      return stream;
    };
  });
  await press('Scan with camera');
  await expect(dialog.getByLabel('Barcode',{exact:true})).toHaveValue('4006381333931', {timeout:12000});
  await expect(dialog.locator('.quick-product').or(dialog.getByRole('button',{name:'Link this barcode to a product'}))).toBeVisible();
  const alreadyLinked=await dialog.locator('.quick-product').isVisible();
  const barcode='LOCAL-'+Date.now();
  await dialog.getByLabel('Barcode',{exact:true}).fill(barcode);
  await press('Look up barcode');
  await press('Link this barcode to a product');
  await dialog.getByLabel('Stock item').selectOption({index:1});
  await press('Assign pack barcode');
  await expect(dialog.locator('.quick-product')).toContainText('Frooto');
  await press('Full pack × 12');
  await expect(dialog.getByLabel('Quantity')).toHaveValue('12');
  const quantity=async()=>Number((await dialog.locator('.entry-movement>p strong').first().innerText()).split(' ')[0]);
  const original=await quantity();
  await press('Add stock');
  await expect.poll(quantity).toBe(original+12);
  await press('Look up barcode');
  await expect(dialog.getByLabel('Quantity')).toHaveValue('1');
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy();
  if(!alreadyLinked){
  await press('New product / barcode');
  await dialog.getByLabel('New store product name').fill('Shop biscuits');
  await dialog.getByLabel('Brand (optional)').fill('Outside bakery');
  await dialog.getByLabel(/Opening stock/).fill('5');
  await press('Scan with camera');
  await expect(dialog.getByLabel('Barcode',{exact:true})).toHaveValue('4006381333931',{timeout:12000});
  await press('Add product');
  await expect(dialog.locator('.quick-product')).toContainText('Shop biscuits');
  await press('Scan with camera');
  await expect(dialog.locator('.quick-product')).toContainText('Shop biscuits');
  await press('Record sale');
  await expect.poll(quantity).toBe(4);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/demo|simulation|ডেমো/i);
});


test('supplier selects neighbourhoods and retailer manages sharing in Profile',async({page})=>{
  await page.goto('/login');
  const press=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await press('Switch to English');
  async function signIn(alias:string){
    await page.locator('#auth-email').fill(alias+'@lenden.test');
    await page.locator('#auth-password').fill(process.env.LENDEN_DEMO_PASSWORD!);
    await page.locator('form button[type=submit]').click();
    await page.locator('.workspace-nav').waitFor();
  }
  await signIn('pran');
  await press('Sales heatmap');
  await expect(page.locator('.sales-pin')).toHaveCount(12,{timeout:15000});
  await page.locator('.sales-pin[title^="Mohakhali"]').click();
  const stats=page.locator('.demand-frame aside');
  await expect(stats.locator(':scope > h3')).toHaveText('Mohakhali');
  await expect(stats.locator('li')).toHaveCount(4,{timeout:15000});
  await press('Markers');
  await page.getByLabel('Product',{exact:true}).selectOption({index:1});
  await press('Apply filters');
  await expect(stats.locator('li')).toHaveCount(1,{timeout:15000});
  await expect(stats.locator(':scope > h3')).toHaveText('Mohakhali');
  await expect(page.locator('.demand-glow')).toBeHidden();
  await page.setViewportSize({width:390,height:760});
  expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBeTruthy();
  await page.locator('.sales-pin').first().click();
  await expect(page.locator('.area-sheet')).toBeVisible();
  await page.locator('.area-sheet form[method=dialog] button').click();
  await press('Sign out');
  await signIn('rahman');
  await expect(page.locator('.workspace-nav')).not.toContainText(/Analytics privacy|Sales heatmap/);
  await press('More');
  await page.locator('#more-pages .avatar').click();
  await page.getByText('Privacy & Data Sharing',{exact:true}).click();
  await page.getByPlaceholder('Find supplier').fill('PRAN');
  await expect(page.getByRole('switch',{name:'PRAN Foods'})).toBeVisible();
});


test('compare neighbourhoods, publish from Banani and check out at the local price',async({page})=>{
  test.setTimeout(60000);
  await page.goto('/login');
  const press=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await press('Switch to English');
  async function signIn(alias:string){
    await page.locator('#auth-email').fill(alias+'@lenden.test');
    await page.locator('#auth-password').fill(process.env.LENDEN_DEMO_PASSWORD!);
    await page.locator('form button[type=submit]').click();
    await page.locator('.workspace-nav').waitFor();
  }
  await signIn('pran');
  await press('Sales heatmap');
  await page.locator('.sales-pin[title^="Banani"]').click();
  await page.getByLabel('Compare area').selectOption({label:'Gulshan'});
  await expect(page.locator('.sales-scroll tbody tr')).toHaveCount(2);
  await expect(page.locator('.sales-plot circle').first()).toBeVisible();
  await press('Create area offer');
  const form=page.locator('dialog #supplier-promo-form');
  await expect(form.getByRole('button',{name:'Banani',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(form.getByPlaceholder('Code')).toHaveValue(/^BANANI10/);
  await expect(form.getByPlaceholder('Label')).toHaveValue(/Banani/);
  const code='BN'+Date.now();
  await form.getByPlaceholder('Code').fill(code);
  await form.getByPlaceholder('Label').fill('Banani mango offer');
  await form.locator('[name=discount]').fill('15');
  await form.locator('[name=packs]').fill('1');
  const published=page.waitForResponse(r=>r.url().endsWith('/promotions')&&r.request().method()==='POST');
  await press('Publish offer');
  const saved=await published;
  await expect(form.getByRole('status')).toContainText('Offer saved');
  await page.locator('.campaign-dialog header button').click();
  await press('Sign out');
  for(const alias of ['karim','rahman']){
    await signIn(alias);
    await page.getByPlaceholder('Search products, brands or SKU').fill('Frooto');
    const card=page.locator('.product-card').filter({hasText:'Frooto'}).first();
    await expect(card).toBeVisible();
    if(alias==='karim'){
      await expect(card).not.toContainText('Local offer');
      await press('Sign out');continue;
    }
    await expect(card).toContainText('Local offer');
    await card.locator('button.add').click();
    await press('My Cart');
    const order=page.waitForResponse(r=>r.url().endsWith('/retailer/orders')&&r.request().method()==='POST');
    await expect(page.getByRole('button',{name:/Place order/})).toBeDisabled();
    await page.locator('.terms-choice select').selectOption('cod');
    await page.getByRole('button',{name:/Place order/}).click();
    const result=await order;
    expect(result.status()).toBe(201);
    const line=(await result.json())[0].items[0];
    expect(line.unit_price).toBe('204.00');
    expect(line.offer_code).toBe(code);
    await expect(page.locator('.order-sheet')).toContainText('Next step');
    await page.keyboard.press('Escape');
  }
  await press('Sign out');
  await signIn('pran');
  await press('Sales heatmap');
  const report=page.locator('.insight-box').filter({hasText:'Campaign performance'});
  await expect(report.locator('.sales-overview b').first()).toHaveText('1');
  await expect(report.locator('.sales-overview b').nth(1)).toHaveText('1');
  const header=await saved.request().headerValue('authorization');
  const ended=await page.request.delete(saved.url()+'/'+(await saved.json()).id,{headers:{Authorization:header!}});
  expect(ended.status()).toBe(204);
});


test('supplier receives a live order and opens its details from the bell',async ({page,request})=>{
  const password=process.env.LENDEN_DEMO_PASSWORD!;
  await page.goto('/login');
  await page.getByRole('button',{name:'Switch to English'}).click();
  await page.locator('#auth-email').fill('pran@lenden.test');
  await page.locator('#auth-password').fill(password);
  const ready=page.waitForResponse(r=>r.url().endsWith('/api/activity')&&r.ok());
  await page.locator('form button[type=submit]').click();
  await ready;
  await page.locator('[data-page=products]').click();
  const buyer=await request.post('/api/auth/login',{data:{email:'rahman@lenden.test',password}});
  const headers={Authorization:'Bearer '+(await buyer.json()).access_token};
  const order=await request.post('/api/retailer/orders',{headers,data:{request_id:crypto.randomUUID(),
    payment_method:'cod',items:[{product_id:1,quantity:1}]}});
  expect(order.status()).toBe(201);
  await expect(page.locator('.notice-toast')).toContainText('New order',{timeout:9500});
  await expect(page.locator('[data-page=incoming] .count-dot')).toBeVisible();
  await page.locator('.bell-launch').click();
  const panel=page.locator('.notice-dialog');
  await panel.getByText('View all notifications').click();
  await panel.getByPlaceholder('Search notifications').fill('New order');
  await panel.locator('article').first().getByLabel('Mark read',{exact:true}).click();
  await expect(panel.locator('article').first()).toHaveAttribute('data-seen','true');
  await panel.locator('article').first().getByText('New order').click();
  await expect(page.locator('.order-sheet')).toContainText('Frooto');
});

test('administrator can inspect accounts and review the activity trail',async ({page})=>{
  await page.goto('/admin/login');
  await page.getByRole('button',{name:'Switch to English'}).click();
  await page.locator('#auth-email').fill('admin@example.com');
  await page.locator('#auth-password').fill(process.env.LENDEN_DEMO_PASSWORD!);
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('.admin-task')).toHaveCount(5);
  await page.locator('[data-page=accounts]').click();
  await page.getByPlaceholder('Name, email, phone or area').fill('pran@');
  await page.locator('.account-list button').click();
  await expect(page.locator('.manage')).toContainText('related complaints');
  await page.getByText('Sign out everywhere').click();
  await expect(page.locator('.admin-confirm')).toBeDisabled();
  await page.getByLabel('Reason for this action').fill('Session review');
  await page.locator('.admin-confirm').click();
  await expect(page.locator('.manage')).toHaveCount(0);
  await page.locator('[data-page=audit]').click();
  await page.getByPlaceholder('Search person, action or record').fill('Account revoke');
  await page.locator('.audit-row').first().locator('summary').click();
  await expect(page.locator('.audit-row').first()).toContainText('Session review');
});


test('catalogue prices follow the selected pack threshold in both languages',async({page})=>{
  await page.goto('/login');
  await page.getByRole('button',{name:'Switch to English'}).click();
  await page.locator('#auth-email').fill('rahman@lenden.test');
  await page.locator('#auth-password').fill(process.env.LENDEN_DEMO_PASSWORD!);
  await page.locator('form button[type=submit]').click();
  const card=page.locator('.product-card').filter({hasText:'ACI Pure Salt'}).first();
  await expect(card).toContainText('3+ packs');
  const price=card.locator('.pack-price strong');
  const original=await price.innerText();
  const increase=card.getByRole('button',{name:/Increase packs/});
  await increase.click();
  await expect(price).toHaveText(original);
  await increase.click();
  await expect(price).not.toHaveText(original);
  await expect(card.locator('.pack-price s')).toBeVisible();
  await page.locator('header button').filter({hasText:'বাংলা'}).click();
  await expect(page.locator('.product-card').filter({hasText:'এসিআই পিওর লবণ'}).first()).toContainText('৩ বা তার বেশি প্যাকে');
});

test('inventory-only staff have no mobile checkout shortcut',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  await page.route('**/api/activity',route=>route.fulfill({json:{
    items:[],badges:[],preferences:{},tasks:{},staff:true,permissions:['inventory']
  }}));
  await page.goto('/login');
  await page.getByRole('button',{name:'Switch to English'}).click();
  await page.locator('#auth-email').fill('rahman@lenden.test');
  await page.locator('#auth-password').fill(process.env.LENDEN_DEMO_PASSWORD!);
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('.product-card').first()).toBeVisible();
  await expect(page.locator('.product-card .add')).toHaveCount(0);
  await expect(page.locator('.mini-cart')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Quick stock'})).toBeVisible();
  await page.getByRole('button',{name:'More',exact:true}).click();
  await expect(page.locator('#more-pages button[data-page=cart]')).toHaveCount(0);
});


test('an opened section reads its own notices and the ledger switches language',async({page,request})=>{
  await page.goto('/login');
  const password=process.env.LENDEN_DEMO_PASSWORD!;
  await page.getByRole('button',{name:'Switch to English'}).click();
  await page.locator('#auth-email').fill('pran@lenden.test');
  await page.locator('#auth-password').fill(password);
  await page.locator('form button[type=submit]').click();
  await page.locator('[data-page=finance]').click();
  await expect(page.locator('.finance')).not.toContainText('Invoices ·');
  await page.getByRole('button',{name:'বাংলায় দেখুন'}).click();
  await expect(page.locator('.finance')).toContainText('বকেয়া');
  const buyer=await request.post('/api/auth/login',{data:{email:'rahman@lenden.test',password}});
  const order=await request.post('/api/retailer/orders',{headers:{Authorization:'Bearer '+(await buyer.json()).access_token},data:{
    request_id:crypto.randomUUID(),payment_method:'cod',items:[{product_id:1,quantity:1}]}});
  expect(order.status()).toBe(201);
  const badge=page.locator('[data-page=incoming] .count-dot');
  await expect(badge).toBeVisible({timeout:15000});
  await page.locator('[data-page=incoming]').click();
  await expect(badge).toHaveCount(0);
});

async function openVerification(page:import('@playwright/test').Page){
  await page.getByRole('button',{name:'Register business'}).click();
  await expect(page.locator('#auth-trade_license_no')).toHaveCount(0);
  await expect(page.getByText('Scan trade licence')).toHaveCount(0);
  const id=String(Date.now()),email='verify'+id+'@example.com',password=process.env.LENDEN_DEMO_PASSWORD!;
  const reg=await page.request.post('/api/auth/register',{data:{email,password,account_type:'retailer',
    business_name:'Sample Mart',owner_name:'Shop owner',area:'Dhaka',address:'Sample road 8',phone:'017'+id.slice(-8)}});
  expect(reg.ok(),await reg.text()).toBeTruthy();
  await page.getByRole('button',{name:'Back to sign in'}).click();
  if(await page.getByRole('button',{name:'Switch to English'}).isVisible())await page.getByRole('button',{name:'Switch to English'}).click();
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill(password);
  await page.locator('form button[type=submit]').click();
  await page.locator('[data-page=verification]').click();
  await expect(page.locator('#verification-licence')).toBeAttached();
}

test('licence PDF fills both fields',async({page})=>{
  await page.goto('/login');
  await page.getByRole('button',{name:'Switch to English'}).click();
  await openVerification(page);
  const {PDFDocument}=await import('pdf-lib');
  const pdf=await PDFDocument.create();
  const sheet=pdf.addPage();
  sheet.drawText('Trade License No: TL-2026-8245',{x:30,y:700});
  sheet.drawText('Business Name: Meghna Store',{x:30,y:650});
  await page.locator('#verification-licence').setInputFiles({name:'store.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())});
  await expect(page.getByLabel('Business Name',{exact:true}).first()).toHaveValue('Meghna Store',{timeout:15000});
  await expect(page.getByLabel('Trade License No',{exact:true}).first()).toHaveValue('TL-2026-8245');
  if(process.env.LENDEN_SAMPLE_FILE){
    await page.locator('#verification-licence').setInputFiles(process.env.LENDEN_SAMPLE_FILE);
    await expect(page.getByLabel('Business Name',{exact:true}).first()).toHaveValue('Meghna Sample Store');
    await expect(page.getByLabel('Trade License No',{exact:true}).first()).toHaveValue('TL-TEST-2026-8245');
  }
});

test('image licence reads locally and an unrelated PDF never supplies a licence',async({page})=>{
  test.setTimeout(75000);
  await page.goto('/login');
  await page.getByRole('button',{name:'Switch to English'}).click();
  await openVerification(page);
  const file=page.locator('#verification-licence');
  const {PDFDocument}=await import('pdf-lib');
  const unrelated=await PDFDocument.create();
  unrelated.addPage().drawText('Grocery receipt 2026');
  await file.setInputFiles({name:'receipt.pdf',mimeType:'application/pdf',buffer:Buffer.from(await unrelated.save())});
  await expect(page.getByText(/licence needs manual review/i)).toBeVisible({timeout:30000});
  await expect(page.getByLabel('Trade License No',{exact:true}).first()).toHaveValue('');
  const png=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=1100;canvas.height=330;
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,1100,330);
    ctx.font='bold 42px Arial';ctx.fillStyle='black';
    ctx.fillText('Trade License No: 32456789',40,90);
    ctx.fillText('Business Name: Market Shop',40,190);
    return canvas.toDataURL().split(',')[1];
  });
  await file.setInputFiles({name:'trade.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await expect(page.getByLabel('Business Name',{exact:true}).first()).toHaveValue('Market Shop',{timeout:25000});
  await expect(page.getByLabel('Trade License No',{exact:true}).first()).toHaveValue('32456789');
});

test('supplier proposes replacement, retailer approves, advance appears and driver completes the selected route',async({page,request,browser})=>{
  test.setTimeout(90000);
  const password=process.env.LENDEN_DEMO_PASSWORD!;
  const buyer=await request.post('/api/auth/login',{data:{email:'rahman@lenden.test',password}});
  const headers={Authorization:'Bearer '+(await buyer.json()).access_token};
  const response=await request.post('/api/retailer/orders',{headers,data:{
    request_id:crypto.randomUUID(),payment_method:'advance_credit',items:[{product_id:1,quantity:2}]}});
  expect(response.status()).toBe(201);
  const [order]=await response.json();
  const ref='ORD-'+String(order.id).padStart(5,'0');
  const login=async(p:typeof page,alias:string)=>{
    await p.goto(new URL('/login',process.env.LENDEN_UI_URL!).href);
    await p.getByRole('button',{name:'Switch to English'}).click();
    await p.locator('#auth-email').fill(alias+'@lenden.test');
    await p.locator('#auth-password').fill(password);
    await p.locator('form button[type=submit]').click();
  };
  await login(page,'pran');
  await page.locator('.order-review-row').filter({hasText:ref}).click();
  const form=page.locator('#order-detail');
  await form.locator('select').first().selectOption({index:1});
  const supplier=await request.post('/api/auth/login',{data:{email:'pran@lenden.test',password}});
  const supplierHeaders={Authorization:'Bearer '+(await supplier.json()).access_token};
  const fleet=await (await request.get('/api/supplier/delivery-plans/suggestions',{headers:supplierHeaders})).json();
  const driver=fleet.drivers[0];
  let days=1;
  while(driver.booked.includes(new Date(Date.now()+days*86400000).toISOString().slice(0,10)))days++;
  const date=new Date(Date.now()+days*86400000).toISOString().slice(0,10);
  await form.locator('input[type=date]').fill(date);
  const submitted=page.waitForResponse(r=>r.url().endsWith('/fulfilment'));
  await form.locator('button[type=submit]').click();
  const result=await submitted;
  expect(result.ok(),await result.text()).toBeTruthy();
  expect((await result.json()).status).toBe('replacement_pending');
  const plan=()=>request.post('/api/supplier/delivery-plans',{headers:supplierHeaders,data:{
    area:order.retailer_area,capacity_packs:driver.capacity,driver_id:driver.id,delivery_date:date,stops:[{order_id:order.id}]}});
  expect((await plan()).ok()).toBeFalsy();
  const shop=await browser.newPage();
  try{
    await login(shop,'rahman');
    await shop.locator('[data-page=orders]').click();
    const row=shop.locator('.order-summary').filter({hasText:ref});
    await expect(row).toContainText('Review replacement');
    await row.click();
    await shop.locator('.order-sheet').getByText('Accept replacement').click();
    await shop.locator('.order-sheet').getByRole('button',{name:'Nagad'}).click();
    await shop.getByPlaceholder('LD42').fill('LD42');
    shop.once('dialog',async d=>{expect(d.message()).toContain('Confirm this transaction?');await d.accept()});
    await shop.locator('.order-sheet').getByText('Confirm payment').click();
    await expect(shop.locator('.order-sheet')).toContainText('Held');
    await expect(page.getByRole('button',{name:/Assign to delivery driver/})).toBeVisible({timeout:15000});
    await page.getByRole('button',{name:/Assign to delivery driver/}).click();
    await expect(page.locator('.route-review').getByRole('checkbox',{name:new RegExp(ref)})).toBeChecked();
    await page.locator('[data-page=invoices]').click();
    await page.getByRole('button',{name:'Active advances'}).click();
    await expect(page.getByText('Advance invoices',{exact:true})).toBeVisible();
    const document=page.locator('.module-three details').filter({hasText:ref}).first();
    await document.locator('summary').click();
    await expect(document).toContainText('Balance at payment');
    const downloaded=page.waitForEvent('download');
    await document.getByText('বাংলা PDF').click();
    expect((await downloaded).suggestedFilename()).toMatch(/^ADV-.*-bn[.]pdf$/);
    await page.getByRole('button',{name:'Payment history'}).click();
    await expect(page.locator('.module-three section').filter({hasText:'Online payments'}).filter({hasText:ref})).toHaveCount(0);
    const booked=await plan();
    expect(booked.ok(),await booked.text()).toBeTruthy();
    const route=(await booked.json()).id;
    const courier=await browser.newPage();
    try{
      await courier.goto(new URL('/login',process.env.LENDEN_UI_URL!).href);
      await courier.getByRole('button',{name:'Switch to English'}).click();
      await courier.getByRole('button',{name:'Driver login'}).click();
      await courier.locator('#auth-phone').fill('01700000001');
      await courier.locator('#auth-password').fill(password);
      await courier.getByRole('button',{name:'Sign In as Driver'}).click();
      await expect(courier.locator('.pulse strong')).toHaveText(['1','0','1']);
      if(await courier.getByLabel('My routes').count())await courier.getByLabel('My routes').selectOption(String(route));
      const stop=courier.locator('#drop-'+order.id);
      await stop.locator('.order-link').first().click();
      await expect(courier.locator('.order-sheet').getByText('Ordered products')).toHaveCount(1);
      await courier.keyboard.press('Escape');
      await courier.context().grantPermissions(['geolocation']);
      await courier.context().setGeolocation({latitude:23.78,longitude:90.4});
      await stop.getByText('Mark On Route',{exact:true}).click();
      await expect(courier.getByRole('button',{name:/^Stop sharing location/})).toBeVisible();
      const currentDriver=async()=>(await (await request.get('/api/supplier/delivery-plans/suggestions',{headers:supplierHeaders})).json()).drivers.find((d:any)=>d.id===driver.id);
      await expect.poll(async()=>(await currentDriver()).active?.position?.lat).toBe(23.78);
      for(const action of ['Mark Arrived','Record Proof & Complete Delivery'])await stop.getByText(action,{exact:true}).click();
      await stop.getByPlaceholder('Person who received the delivery').fill('Shop owner');
      await shop.getByRole('button',{name:'Generate delivery code'}).click({timeout:15000});
      const otp=await shop.locator('.handoff [role=status]').innerText();
      await stop.getByLabel('Delivery code from retailer').fill(otp);
      await stop.getByText('Complete & Save Proof').click();
      await expect(courier.locator('.pulse strong')).toHaveText(['1','1','0']);
      expect((await currentDriver()).booked).not.toContain(date);
      await shop.getByRole('button',{name:'Confirm delivery & add stock'}).click({timeout:15000});
      await expect(shop.locator('.order-sheet')).toContainText('INV-');
      await expect(shop.locator('.order-sheet')).toContainText('Released');
    }finally{await courier.close()}
  }finally{await shop.close()}
});


test('shop-only restock, direct ledger and duplicate issue protection',async({page,request})=>{
  const email='rahman@lenden.test',password=process.env.LENDEN_DEMO_PASSWORD!;
  const auth=await request.post('/api/auth/login',{data:{email,password}});
  const headers={Authorization:'Bearer '+(await auth.json()).access_token};
  const name='Local biscuit '+Date.now();
  const created=await request.post('/api/inventory/items',{headers,data:{name,opening:5}});
  const item=(await created.json()).item_id;
  await page.goto('/login');
  await page.getByRole('button',{name:'Switch to English'}).click();
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill(password);
  await page.locator('form button[type=submit]').click();
  await page.locator('[data-page=inventory]').click();
  const line=page.locator('#stock-'+item);
  await line.getByRole('button',{name:'Sell'}).click();
  await line.locator('.reorder-link').click();
  const suggestion=page.locator('#restock-'+item);
  await expect(suggestion.locator('input[name=qty]')).toHaveValue('3');
  await suggestion.getByRole('button').click();
  await expect(line.locator('.stock-count strong')).toContainText('7');
  await expect(suggestion).toHaveCount(0);
  const orders=await (await request.get('/api/retailer/orders?page_size=50',{headers})).json();
  const delivered=orders.items.find((o:any)=>o.status==='delivered');
  expect(delivered).toBeTruthy();
  await page.locator('[data-page=finance]').click();
  await expect(page.locator('.journal')).toBeVisible();
  await expect(page.getByLabel('Select order',{exact:true})).toHaveCount(0);
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export CSV'}).click();
  expect((await download).suggestedFilename()).toMatch(/csv$/);
  await page.locator('[data-page=orders]').click();
  const open=()=>page.locator('.order-summary').filter({hasText:'ORD-'+String(delivered.id).padStart(5,'0')}).first().click();
  await open();
  const sheet=page.locator('dialog.order-sheet');
  await expect(sheet).toBeVisible();
  const report=sheet.locator('.handoff');
  await expect(report).toBeVisible();
  if(await report.locator('summary').count()){
    await report.locator('summary').click();
    await report.locator('.missing-items input').first().fill('2');
    await report.getByLabel('Product and details').fill('Two missing test units');
    await report.getByRole('button',{name:'Send report'}).click();
  }
  await expect(report).toContainText('Awaiting review');
  await page.keyboard.press('Escape');
  await open();
  await expect(report).toContainText('Awaiting review');
  await expect(report.locator('summary')).toHaveCount(0);
});


test('recovery available on both login screens',async({page})=>{
  await page.goto('/login');
  await page.getByRole('button',{name:'Switch to English'}).click();
  for(const driver of [false,true]){
    if(driver)await page.getByRole('button',{name:'Driver login'}).click();
    await page.getByRole('button',{name:'Forgot password?'}).click();
    const dialog=page.locator('.recover-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[name=identifier]')).toHaveAttribute('type',driver?'tel':'email');
    await expect(dialog.getByRole('button',{name:'Reset password'})).toBeVisible();
    await page.keyboard.press('Escape');
  }
});

for(const [email,n] of [['pran@lenden.test',10],['rahman@lenden.test',11],['admin@example.com',7]] as const){
  test('workspace navigation and mobile layout '+email,async({page})=>{
    test.setTimeout(100000);
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.stack||e.message));
    page.on('response',r=>{if(r.url().includes('/api/')&&r.status()>=500)errors.push(r.url())});
    await page.setViewportSize({width:1366,height:768});
    await page.goto(email==='admin@example.com'?'/admin/login':'/login');
    await page.getByRole('button',{name:'Switch to English'}).click();
    await page.locator('#auth-email').fill(email);
    await page.locator('#auth-password').fill(process.env.LENDEN_DEMO_PASSWORD!);
    await page.locator('.sign-in-form button[type=submit]').click();
    const nav=page.locator('[data-page]:visible');
    await expect(nav).toHaveCount(n);
    const pages=await nav.evaluateAll(els=>els.map(el=>el.getAttribute('data-page')));
    for(const key of pages){
      const link=page.locator('[data-page="'+key+'"]:visible');
      await link.click();
      await expect(link).toHaveAttribute('aria-current','page');
      await page.waitForTimeout(360);
      if(key==='finance'&&n>7)await expect(page.locator('.journal')).toBeVisible();
      await page.setViewportSize({width:390,height:844});
      await page.waitForTimeout(150);
      const extra=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      if(extra>3)errors.push(key+' horizontal overflow '+extra);
      await page.setViewportSize({width:1366,height:768});
    }
    expect(errors).toEqual([]);
  });
}

test('COD shows each cash handoff and clears the retailer before supplier settlement',async({page,request,browser})=>{
  test.setTimeout(90000);
  const password=process.env.LENDEN_DEMO_PASSWORD!;
  const buyer=await request.post('/api/auth/login',{data:{email:'rahman@lenden.test',password}});
  const headers={Authorization:'Bearer '+(await buyer.json()).access_token};
  const response=await request.post('/api/retailer/orders',{headers,data:{
    request_id:crypto.randomUUID(),payment_method:'cod',items:[{product_id:1,quantity:2}]}});
  expect(response.status()).toBe(201);
  const [order]=await response.json();
  const ref='ORD-'+String(order.id).padStart(5,'0');
  const login=async(p:typeof page,alias:string)=>{
    await p.goto(new URL('/login',process.env.LENDEN_UI_URL!).href);
    await p.getByRole('button',{name:'Switch to English'}).click();
    await p.locator('#auth-email').fill(alias+'@lenden.test');
    await p.locator('#auth-password').fill(password);
    await p.locator('form button[type=submit]').click();
  };
  await login(page,'pran');
  const supplier=await request.post('/api/auth/login',{data:{email:'pran@lenden.test',password}});
  const supplierHeaders={Authorization:'Bearer '+(await supplier.json()).access_token};
  const fleet=await (await request.get('/api/supplier/delivery-plans/suggestions',{headers:supplierHeaders})).json();
  const driver=fleet.drivers[0];
  let days=1;
  while(driver.booked.includes(new Date(Date.now()+days*86400000).toISOString().slice(0,10)))days++;
  const date=new Date(Date.now()+days*86400000).toISOString().slice(0,10);
  const accepted=await request.post('/api/supplier/orders/'+order.id+'/fulfilment',{headers:supplierHeaders,
    data:{expected_delivery:date,items:[{item_id:order.items[0].id,confirmed_packs:2}]}});
  expect(accepted.ok(),await accepted.text()).toBeTruthy();
  const plan=()=>request.post('/api/supplier/delivery-plans',{headers:supplierHeaders,data:{
    area:order.retailer_area,capacity_packs:driver.capacity,driver_id:driver.id,delivery_date:date,stops:[{order_id:order.id}]}});

  const shop=await browser.newPage();
  try{
    await login(shop,'rahman');
    await shop.locator('[data-page=orders]').click();
    const row=shop.locator('.order-summary').filter({hasText:ref});
    await row.click();
    const booked=await plan();
    expect(booked.ok(),await booked.text()).toBeTruthy();
    const route=(await booked.json()).id;
    const courier=await browser.newPage();
    try{
      await courier.goto(new URL('/login',process.env.LENDEN_UI_URL!).href);
      await courier.getByRole('button',{name:'Switch to English'}).click();
      await courier.getByRole('button',{name:'Driver login'}).click();
      await courier.locator('#auth-phone').fill('01700000001');
      await courier.locator('#auth-password').fill(password);
      await courier.getByRole('button',{name:'Sign In as Driver'}).click();
      await expect(courier.locator('.pulse strong')).toHaveText(['1','0','1']);
      if(await courier.getByLabel('My routes').count())await courier.getByLabel('My routes').selectOption(String(route));
      const stop=courier.locator('#drop-'+order.id);
      await stop.locator('.order-link').first().click();
      await expect(courier.locator('.order-sheet').getByText('Ordered products')).toHaveCount(1);
      await courier.keyboard.press('Escape');
      await courier.context().grantPermissions(['geolocation']);
      await courier.context().setGeolocation({latitude:23.78,longitude:90.4});
      await stop.getByText('Mark On Route',{exact:true}).click();
      await expect(courier.getByRole('button',{name:/^Stop sharing location/})).toBeVisible();
      const currentDriver=async()=>(await (await request.get('/api/supplier/delivery-plans/suggestions',{headers:supplierHeaders})).json()).drivers.find((d:any)=>d.id===driver.id);
      await expect.poll(async()=>(await currentDriver()).active?.position?.lat).toBe(23.78);
      for(const action of ['Mark Arrived','Record Proof & Complete Delivery'])await stop.getByText(action,{exact:true}).click();
      await stop.getByPlaceholder('Person who received the delivery').fill('Shop owner');
      await shop.getByRole('button',{name:'Generate delivery code'}).click({timeout:15000});
      const otp=await shop.locator('.handoff [role=status]').innerText();
      await stop.getByLabel('Delivery code from retailer').fill(otp);
      await stop.getByText('Complete & Save Proof').click();
      await expect(courier.locator('.pulse strong')).toHaveText(['1','1','0']);
      expect((await currentDriver()).booked).not.toContain(date);
      await shop.getByRole('button',{name:'Confirm delivery & add stock'}).click({timeout:15000});
      await expect(shop.locator('.order-sheet')).toContainText('INV-');
      const confirm=async(p:typeof page)=>{
        const btn=p.locator('.order-sheet #cash-record button.confirm');
        await expect(btn).toBeVisible({timeout:16000});
        if(p===courier){
          const input=p.locator('#cash-record input[name=amount]');
          const paid=await shop.locator('#cash-record h3').innerText();
          await expect(input).toHaveValue(Number(paid.replace(/[^0-9.]/g,'')).toFixed(2));
        }
        p.once('dialog',async d=>{expect(d.message()).toContain('Confirm this transaction?');await d.accept()});
        await btn.click();
        await expect(btn).toHaveCount(0);
      };
      await confirm(shop);
      await page.locator('[data-page=invoices]').click();
      const pending=page.locator('.cash-desk .j-row').filter({hasText:ref});
      await expect(pending).toContainText('Retailer reported payment');
      await stop.getByText('Order details & cash').click();
      await confirm(courier);
      await expect(shop.locator('.complete-guide')).toBeVisible({timeout:16000});
      await shop.getByRole('button',{name:'View invoice'}).click();
      await expect(shop.locator('#current-invoice')).toBeInViewport();
      await pending.locator('button').click();
      await confirm(page);
      await expect(page.locator('.complete-guide')).toBeVisible();
    }finally{await courier.close()}
  }finally{await shop.close()}
});
