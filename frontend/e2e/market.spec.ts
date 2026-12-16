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
  await page.goto('/');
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
  await expect(dialog.getByRole('button',{name:'Link this barcode to a product'})).toBeVisible();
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
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/demo|simulation|ডেমো/i);
});


test('supplier selects neighbourhoods and retailer manages sharing in Profile',async({page})=>{
  await page.goto('/');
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
  await expect(page.locator('.sales-pin')).toHaveCount(12);
  await page.locator('.sales-pin[title^="Mohakhali"]').click();
  const stats=page.locator('.demand-frame aside');
  await expect(stats.locator(':scope > h3')).toHaveText('Mohakhali');
  await expect(stats.locator('li')).toHaveCount(4);
  await press('Markers');
  await page.getByLabel('Product',{exact:true}).selectOption({index:1});
  await press('Apply filters');
  await expect(stats.locator('li')).toHaveCount(1);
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
  await page.goto('/');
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
    await page.getByRole('button',{name:/Place order/}).click();
    const result=await order;
    expect(result.status()).toBe(201);
    const line=(await result.json())[0].items[0];
    expect(line.unit_price).toBe('204.00');
    expect(line.offer_code).toBe(code);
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
  await page.goto('/');
  await page.getByRole('button',{name:'Switch to English'}).click();
  await page.locator('#auth-email').fill('pran@lenden.test');
  await page.locator('#auth-password').fill(password);
  const ready=page.waitForResponse(r=>r.url().endsWith('/api/activity')&&r.ok());
  await page.locator('form button[type=submit]').click();
  await ready;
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
  await page.goto('/');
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
  await page.goto('/');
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
  await page.goto('/');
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
