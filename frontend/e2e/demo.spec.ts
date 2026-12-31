import { test, expect, type Page, type APIRequestContext } from '@playwright/test';

test.skip(process.env.LENDEN_CATALOGUE==='market','Requires legacy fixture data');
const password = process.env.LENDEN_DEMO_PASSWORD!;
test.use({ baseURL: process.env.LENDEN_UI_URL || 'http://127.0.0.1:5194', channel: process.env.LENDEN_BROWSER });
const button = (page: Page, name: string) => page.getByRole('button', {name, exact:true});

test.beforeEach(async ({page}) => {
  expect(password, 'Set LENDEN_DEMO_PASSWORD for an isolated seed').toBeTruthy();
  await page.goto('/login');
  await button(page, 'Switch to English').click();
  await expect(page.locator('body')).not.toContainText(/demo|ডেমো/i);
});

async function login(page: Page, role: string) {
  if(role==='Admin')await page.goto('/admin/login');
  else if(new URL(page.url()).pathname==='/admin/login')await page.goto('/login');
  await page.locator('#auth-email').fill(role==='Admin'?'admin@example.com':role.toLowerCase()+'-a@demo.lenden.invalid');
  await page.locator('input[type=password]').fill(password);
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('.workspace-nav')).toBeVisible();
}

test('registration offers only proprietor, invite or verified phone', async ({page}) => {
  await button(page,'Register business').click();
  const link = page.locator('select').filter({has:page.locator('option[value=invite]')});
  await expect(link.locator('option')).toHaveCount(3);
  for (const method of ['invite','phone']) {
    await link.selectOption(method);
    await expect(page.locator('form')).toContainText('authorization letter');
  }
});

test('mobile retailer checks out across suppliers and checks verified status', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await login(page,'Retailer');
  for (const name of ['Potata','Rin Advanced']) {
    await page.locator('.product-card').filter({hasText:name}).first().locator('button.add').click();
  }
  await expect(button(page,'My Cart')).toBeInViewport();
  await button(page,'My Cart').click();
  await expect(page).toHaveURL(/#cart$/);
  await page.locator('.terms-choice select').selectOption('cod');
  await page.getByRole('button',{name:/Place order/}).click();
  await expect(page).toHaveURL(/#orders$/);
  await expect(page.getByText(/Created 2 order/)).toBeVisible();
  await button(page,'Stock').click();
  await expect(button(page,'New product / barcode')).toBeVisible();
  await page.getByRole('button',{name:/^More(?: \d+)?$/}).click();
  await button(page,'Business verification').click();
  await expect(page.getByText('Trading enabled')).toBeVisible();
  await expect(button(page,'Open selfie camera')).toHaveCount(0);
});

test('supplier can manage policy, inventory and shop routes', async ({page}) => {
  await login(page,'Supplier');
  await page.getByText('Pending order policy').click();
  const saved = page.waitForResponse(r => r.url().endsWith('/supplier/order-policy') && r.request().method() === 'PUT');
  await button(page,'Save policy').click();
  expect((await saved).ok()).toBeTruthy();
  await button(page,'My Products').click();
  await expect(button(page,'Update stock').first()).toBeVisible();
  await button(page,'Deliveries').click();
  await expect(page.getByText('Suggested routes')).toBeVisible();
  await expect(page.getByText('Supplier depot')).toHaveCount(0);
});

test('admin has no sample reset controls', async ({page})=>{
  await login(page,'Admin');
  await expect(page.locator('body')).not.toContainText(/demo|ডেমো/i);
});

test('driver signs in with phone and sees a route to the shop', async ({page,request}) => {
  const auth = await request.post('/api/auth/login',{data:{email:'supplier-b@demo.lenden.invalid',password}});
  const headers = {Authorization:'Bearer ' + (await auth.json()).access_token};
  const path = '/api/supplier/delivery-plans';
  const plans = await (await request.get(path,{headers})).json();
  if (!plans.length) {
    const order = await (await request.get('/api/supplier/orders/2',{headers})).json();
    const res = await request.post(path,{headers,data:{area:'Dhaka',capacity_packs:10,
      driver_id:3,delivery_date:order.expected_delivery,stops:[{order_id:2}]}});
    await expect(res).toBeOK();
  }
  await button(page,'Driver login').click();
  await page.locator('#auth-phone').fill('01700000003');
  await page.locator('#auth-password').fill(password);
  await button(page,'Sign In as Driver').click();
  await expect(page.getByRole('link',{name:'Navigate to shop entrance'})).toBeVisible();
  await expect(page.locator('.driver-map .route-dot')).toHaveText('1');
});

async function startCameraTest(page: Page, request: APIRequestContext) {
  await setupCamera(page,request);
  await page.route(/(?:vladmandic.*human.*js|human\.esm-[\w-]+\.js)/, route => route.fulfill({
    contentType:'text/javascript',
    body:`export class Human {
      async load() {}
      match = { similarity: () => Number(document.body.dataset.score || 0.47) };
      frame=0;
      async detect() {
        this.frame++;
        if (document.body.dataset.drop) {
          delete document.body.dataset.drop;
          return {face:[]};
        }
        const mesh = Array(468).fill([0,0]);
        const yaw = Number(document.body.dataset.yaw || 0);
        const pitch = Number(document.body.dataset.pitch || 0);
        const face = {mesh,rotation:{angle:{yaw,pitch}},embedding:Array(1024).fill(this.frame>1 && document.body.dataset.other ? -0.25 : 0.25),boxRaw:[.2,.2,.6,.6],box:[5,5,80,80]};
        return {face:document.body.dataset.multi ? [face,face] : [face]};
      }
    }`
  }));
  const sample = await page.locator('header').first().screenshot();
  await page.locator('input[accept*="image/jpeg"]:not([aria-label="Profile photo"])').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:sample});
}

test('camera rejects a different descriptor even with a high legacy score',async({page,request})=>{
  await startCameraTest(page,request);
  await page.evaluate(()=>{document.body.dataset.other='yes';document.body.dataset.score='0.92'});
  const outcomes:string[]=[];
  page.on('request',r=>{if(r.url().includes('/identity/demo/'))outcomes.push(r.url().split('/').pop()!)});
  await button(page,'Open selfie camera').click();
  await expect(page.getByText('Face mismatch',{exact:true})).toBeVisible();
  expect(outcomes).toEqual(['face_mismatch']);
  await expect(page.getByText('Face matched',{exact:true})).toHaveCount(0);
});

test('camera permission denial and low light allow recovery without advancing', async ({page,request}) => {
  await startCameraTest(page,request);
  await page.evaluate(()=>{
    const devices = navigator.mediaDevices;
    const capture = devices.getUserMedia;
    devices.getUserMedia = async () => {
      devices.getUserMedia = capture;
      throw new DOMException('Denied', 'NotAllowedError');
    };
    document.body.dataset.dark = '1';
    document.body.dataset.score = '0.9';
  });
  await button(page,'Open selfie camera').click();
  await expect(page.getByText('Allow camera access and try again.')).toBeVisible();
  await button(page,'Try again').click();
  await expect(page.getByText('Use even light on your face.')).toBeVisible();
  await expect(page.locator('.scan-percent')).toHaveText('0%');
  await page.evaluate(()=>{delete document.body.dataset.dark});
  await expect(page.getByText('Lift your chin slightly.',{exact:true})).toBeVisible();
  await button(page,'Close camera').click();
  await expect(page.locator('.face-scan')).toHaveCount(0);
});

test('camera ignores a dropped frame and shows an expired session once', async ({page, request}) => {
  await startCameraTest(page,request);
  let submissions = 0;
  await page.route('**/verification/identity/demo/success', route => {
    submissions++;
    return route.fulfill({status:401,json:{detail:'Unauthorized'}});
  });
  await page.evaluate(()=>{ document.body.dataset.score='0.91'; });
  await button(page,'Open selfie camera').click();
  const prompt = page.locator('.face-cue [role=status]');
  await expect(prompt).toHaveText('Lift your chin slightly.');
  await page.evaluate(()=>{
    document.body.dataset.drop='1';
    const cue=document.querySelector('.face-cue [role=status]')!;
    new MutationObserver(()=>{document.body.dataset.change=cue.textContent!}).observe(cue,{subtree:true,childList:true,characterData:true});
  });
  await page.waitForFunction(()=>!document.body.dataset.drop);
  await page.waitForTimeout(480);
  expect(await page.evaluate(()=>document.body.dataset.change)).toBeUndefined();
  await page.evaluate(()=>{document.body.dataset.pitch='-0.18'});
  await expect(page.getByText('Your session expired. Sign in again to finish verification.')).toBeVisible({timeout:15000});
  await expect(page.getByText('Unauthorized')).toHaveCount(0);
  await expect(page.locator('.face-scan')).toHaveCount(0);
  expect(submissions).toBe(1);
});

test('new retailer can resume after outage and retry uncertain demo camera input', async ({page, request}) => {
  await startCameraTest(page,request);
  const outcomes: string[] = [];
  page.on('request', req => { if(req.url().includes('/identity/demo/')) outcomes.push(req.url().split('/').pop()!); });
  await button(page,'Open selfie camera').click();
  await expect(page.getByText(/Uncertain match/)).toBeVisible();
  await page.evaluate(()=>{ document.body.dataset.multi = 'yes'; });
  await expect(button(page,'Try again')).toBeVisible();
  expect(outcomes).toEqual([]);
  await page.evaluate(()=>{ delete document.body.dataset.multi; document.body.dataset.score='0.2'; });
  await button(page,'Try again').click();
  await expect(page.getByText(/faces do not match/).filter({visible:true})).toBeVisible();
  await page.evaluate(()=>{ document.body.dataset.score='0.9'; });
  await button(page,'Try again').click();
  const ring = page.getByRole('progressbar',{name:'Face scan progress'});
  const pose = (yaw:number,pitch:number) => page.evaluate(([x,y])=>{
    document.body.dataset.yaw=String(x);
    document.body.dataset.pitch=String(y);
  },[yaw,pitch]);
  await expect(ring).toHaveAttribute('aria-valuenow','20');
  await pose(-0.23,0);
  await page.waitForTimeout(350);
  await expect(ring).toHaveAttribute('aria-valuenow','20');
  await button(page,'Close camera').click();
  await expect(ring).toBeHidden();
  expect(outcomes).toEqual(['face_mismatch']);
  await pose(0,0);
  await page.setViewportSize({width:390,height:844});
  const started = Date.now();
  await button(page,'Open selfie camera').click();
  await expect(page.getByText('Lift your chin slightly.',{exact:true})).toBeVisible();
  await expect(page.locator('.scan-guide')).toBeVisible();
  await expect(page.locator('.scan-percent')).toHaveText('20%');
  await pose(0,-0.06);
  await expect(ring).toHaveAttribute('aria-valuenow','20');
  await pose(0,-0.18);
  await expect(page.getByText('Hold still with your chin raised.')).toBeVisible();
  await pose(0,0);
  await expect(page.getByText('Lift your chin slightly.',{exact:true})).toBeVisible();
  const saved = Number(await ring.getAttribute('aria-valuenow'));
  expect(saved).toBeGreaterThanOrEqual(20);
  expect(saved).toBeLessThan(100);
  await pose(0,-0.18);
  await page.waitForFunction(()=>Number(document.querySelector('.face-scan [role=progressbar]')?.getAttribute('aria-valuenow')) >= 50);
  expect(Number(await ring.getAttribute('aria-valuenow'))).toBeLessThan(90);
  await page.waitForFunction(()=>document.querySelector('.face-scan [aria-valuenow="100"]'));
  expect(Date.now()-started).toBeGreaterThanOrEqual(10000);
  await expect(page.locator('.scan-percent')).toHaveText('100%');
  await expect(page.getByText('Face matched',{exact:true})).toBeVisible();
  expect(outcomes).toEqual(['face_mismatch','success']);
});

test('retailer assigns, reads and removes a carton barcode', async ({page}) => {
  await login(page,'Retailer');
  await button(page,'Stock & receipts').click();
  await button(page,'New product / barcode').click();
  const stock = page.locator('section').filter({has:button(page,'Assign pack barcode')}).last();
  await stock.getByLabel('Stock item').selectOption({label:'PRAN Potata Spicy Biscuits'});
  const barcode = Date.now().toString();
  await page.getByPlaceholder('Barcode',{exact:true}).fill(barcode);
  await page.getByLabel('Units per barcode').fill('12');
  await button(page,'Assign pack barcode').click();
  await expect(stock.getByText(barcode,{exact:false})).toBeVisible();
  await button(page,'Look up barcode').click();
  await expect(page.getByText(/12 pcs per barcode/)).toBeVisible();
  await button(page,'New product / barcode').click();
  const row = stock.getByText(barcode,{exact:false});
  page.once('dialog', d=>d.accept());
  await row.locator('..').getByRole('button',{name:'Remove'}).click();
  await expect(row).toHaveCount(0);
  await button(page,'Look up barcode').click();
  await expect(page.getByText(/Unknown barcode/)).toBeVisible();
});

async function setupCamera(page: Page, request: APIRequestContext) {
  const id = Date.now().toString();
  const email = 'preview'+id+'@example.com';
  const registration = await request.post('/api/auth/register',{data:{
    email, password, account_type:'retailer', business_name:'Sample Mart', owner_name:'Sample Owner',
    area:'Dhaka', address:'Sample Road 1', phone:'017'+id.slice(-8), trade_license_no:'TL-'+id
  }});
  await expect(registration).toBeOK();
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.locator('form button[type=submit]').click();
  await button(page,'Business verification').click();
  const auth = await request.post('/api/auth/login',{data:{email,password}});
  const outage = await request.post('/api/verification/identity/demo/provider_unavailable',{
    headers:{Authorization:'Bearer '+(await auth.json()).access_token}
  });
  await expect(outage).toBeOK();

  // Supply synthetic video so tests never need physical camera access.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      const timer = setInterval(()=>{
        ctx.fillStyle = document.body.dataset.dark ? '#111111' : '#aaaaaa';
        ctx.fillRect(0,0,300,150);
      },40);
      const stream = canvas.captureStream(20);
      setTimeout(()=>clearInterval(timer), 60000);
      return stream;
    };
  });
}

test('bundled face model rejects a sample without a face', async ({page,request}) => {
  await setupCamera(page,request);
  const buffer = await page.locator('header').first().screenshot();
  await page.locator('input[accept*="image/jpeg"]:not([aria-label="Profile photo"])').setInputFiles({name:'empty.png',mimeType:'image/png',buffer});
  await button(page,'Open selfie camera').click();
  await expect(page.getByText('Choose a clear crop showing one NID portrait.',{exact:true})).toBeVisible({timeout:15000});
});

test('supplier creates, edits and removes an offer', async ({page}) => {
  await login(page,'Supplier');
  await button(page,'My Products').click();
  await button(page,'Promo').first().click();
  const form = page.locator('#supplier-promo-form');
  const code = 'P'+Date.now().toString().slice(-8);
  await form.getByPlaceholder('Code').fill(code);
  await form.getByPlaceholder('Label').fill(code);
  await form.getByRole('button',{name:'Add Promotion'}).click();
  const offer = form.locator('.existing-offer').filter({hasText:code});
  await offer.getByRole('button',{name:'Edit'}).click();
  await form.getByPlaceholder('Label').fill(code+' updated');
  await form.getByRole('button',{name:'Save offer'}).click();
  await expect(offer).toContainText('updated');
  page.once('dialog', d=>d.accept());
  await offer.getByRole('button',{name:'Remove'}).click();
  await expect(offer).toHaveCount(0);
});

test('approved proprietor stages renewal evidence while trading stays available', async ({page}) => {
  await login(page,'Retailer');
  await button(page,'Business verification').click();
  await expect(page.getByText('Trading enabled')).toBeVisible();
  await expect(button(page,'Submit for Verification')).toHaveCount(0);
  await expect(button(page,'Send Phone OTP')).toHaveCount(0);
  await page.locator('summary').filter({hasText:'Business information'}).click();
  await page.getByLabel('Trade licence number').fill('TL-'+Date.now());
  await button(page,'Submit business changes').click();
  const upload = button(page,'Upload renewal documents');
  await expect(upload).toBeVisible();
  const buffer = await page.locator('header').first().screenshot();
  await page.locator('input[type=file]:not([aria-label="Profile photo"])').setInputFiles({name:'demo.png',mimeType:'image/png',buffer});
  await upload.click();
  await expect(page.getByText('Renewal documents submitted.')).toBeVisible();
  await expect(button(page,'Stock & receipts')).toBeVisible();
});

test('weighed sales and whole pieces on mobile', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await login(page,'Retailer');
  await button(page,'Stock').click();
  const rice = page.locator('.stock-line').filter({hasText:'Loose rice'});
  const potata = page.locator('.stock-line').filter({hasText:'Potata'});
  await expect(rice).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await potata.getByLabel(/^Quantity/).fill('0.5');
  await expect(potata.getByRole('button',{name:'Sell'})).toBeDisabled();
  const before = parseFloat(await rice.locator('.stock-count').innerText());
  await rice.getByLabel('Display unit').selectOption('small');
  await rice.getByLabel(/^Quantity/).fill('250');
  await rice.getByRole('button',{name:'Sell'}).click();
  await expect(rice.locator('.stock-count')).toContainText((before-.25)+' kg');
  await page.getByRole('searchbox').fill('চাল');
  await expect(rice).toBeVisible();
  await expect(potata).toHaveCount(0);
  await button(page,'New product / barcode').click();
  await page.getByLabel('New store product name').fill('Loose oil '+Date.now());
  await page.getByLabel('Selling unit').selectOption('litre');
  await button(page,'Add product').click();
  const entry = page.locator('.stock-entry');
  await expect(entry.getByLabel('Display unit')).toBeVisible();
  await entry.getByLabel('Display unit').selectOption('small');
  await entry.getByLabel('Quantity',{exact:true}).fill('750');
  await button(page,'Receive external purchase').click();
  await expect(entry.getByRole('status')).toContainText('0.75 L');
});

test('aisle selection is stable and both All products controls clear filters', async ({page}) => {
  await login(page,'Retailer');
  const cards = page.locator('.product-card');
  await expect(cards.first()).toBeVisible();
  const total = await cards.count();
  const tile = page.locator('.aisle-tile').first();
  const bounds = await tile.boundingBox();
  await button(page,'Unilever').click();
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Rin');
  await expect(button(page,'Rin')).toHaveCount(0);
  await expect(page.locator('.aisle-brands button img')).toHaveCount(await page.locator('.aisle-brands button').count());
  await page.getByRole('checkbox',{name:'In stock'}).check();
  await page.getByRole('combobox',{name:'Suppliers'}).selectOption({index:1});
  await page.getByRole('combobox',{name:'Area'}).selectOption({index:1});
  await page.getByPlaceholder('Search products, brands or SKU').fill('unmatched');
  await expect(cards).toHaveCount(0);
  await tile.click();
  await expect(cards).toHaveCount(total);
  await expect(tile).toHaveAttribute('aria-pressed','true');
  expect((await tile.boundingBox())?.x).toEqual(bounds?.x);
  await button(page,'Grains').click();
  await expect(cards).toHaveCount(1);
  await page.locator('.aisles').getByRole('button',{name:'All products'}).first().click();
  await expect(cards).toHaveCount(total);
  await button(page,'Stock & receipts').click();
  await page.getByRole('searchbox').fill('unmatched');
  await page.locator('.stock-filter summary').click();
  await page.locator('.aisle-tile').first().click();
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await expect(page.locator('.stock-line').first()).toBeVisible();
});

test('mobile receipt uses the delivered limit and moves a counted line to history', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const line = {order_id:30,line_id:90,product_id:22,supplier:'Demo Pantry',name:'Demo Rice',
    image_path:'/products/rice.webp',unit:'kg',delivered:15,limit:15,received:null as number|null,receipt_id:null as number|null};
  await page.route('**/api/inventory/deliveries',r=>r.fulfill({json:[line]}));
  await page.route('**/api/retailer/order-lines/90/receipt',r=>{
    expect(r.request().postDataJSON()).toEqual({product_id:22,units:14});
    line.received=14; line.receipt_id=72;
    return r.fulfill({status:201,json:{receipt_id:72}});
  });
  await login(page,'Retailer');
  await button(page,'Stock').click();
  const count = page.getByLabel('Count received · Rice');
  await count.fill('16');
  await expect(button(page,'Add to stock')).toBeDisabled();
  await count.fill('14');
  await expect(page.getByText(/Short by 1 kg/)).toBeVisible();
  page.once('dialog',d=>d.accept());
  await button(page,'Add to stock').click();
  await expect(page.locator('.receipt-record')).toContainText('14 kg');
  await expect(count).toHaveCount(0);
  await expect(page.getByText('No deliveries waiting')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('pinned shopping navigation preserves the cart and opens orders in place', async ({page}) => {
  await login(page,'Retailer');
  await page.locator('.product-card').filter({hasText:'Potata'}).first().locator('button.add').click();
  await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
  await expect(button(page,'My Cart')).toBeInViewport();
  await expect(button(page,'My Orders')).toBeInViewport();
  await expect(page.locator('.pack-count')).toHaveText('1');
  await button(page,'My Orders').click();
  await expect(page.locator('.product-card')).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'My Orders'})).toBeVisible();
  await page.reload();
  await page.locator('.order-summary').first().click();
  await page.locator('.order-sheet .sheet-title button').click();
  await expect(page.locator('.order-detail')).toBeVisible();
  await page.locator('.order-detail').getByRole('button',{name:'Buy again'}).click();
  await expect(page.locator('.checkout-summary')).toBeVisible();
  expect(await page.locator('.checkout-panel').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBeTruthy();
  await expect(page.locator('.cart-lines')).toContainText('Potata');
  await page.goBack();
  await expect(page.getByRole('heading',{name:'My Orders'})).toBeVisible();
  await button(page,'Catalogue').click();
  await expect(page.locator('.order-summary')).toHaveCount(0);
  await expect(page.locator('.product-card').first()).toBeVisible();
});

test('retailer sees pack pricing, aligned stock and matching delivery stages', async ({page}) => {
  await login(page,'Retailer');
  const banner = page.locator('.offer-hero');
  await expect(banner).toBeVisible();
  for (const selector of ['.shop-tools', '.aisles']) {
    const box = (await page.locator(selector).boundingBox())!;
    expect(box.y + box.height).toBeLessThan((await banner.boundingBox())!.y);
  }
  await expect(page.locator('.pack-price').first()).toContainText('/ pack');
  await button(page,'Stock & receipts').click();
  await expect(page.locator('.stock-count').first()).toHaveCSS('text-align','right');
  await button(page,'Deliveries').click();
  await page.route('**/retailer/orders/99/delivery', route => route.fulfill({
    json:{order_id:99,stage:'delivered_in_inspection'}
  }));
  await page.route('**/retailer/orders/98/delivery', route => route.fulfill({
    json:{order_id:98,stage:'delivered'}
  }));
  for (const [id, label] of [['99','Delivered, awaiting inspection'],['98','Delivered']]) {
    await page.getByPlaceholder('Or enter Order ID').fill(id);
    await button(page,'Track').click();
    await expect(page.locator('.delivery-stage')).toHaveText('Stage: ' + label);
    await expect(page.locator('.delivery-steps [aria-current=step]')).toHaveText(label);
  }
});

test('supplier reviews incoming work and checks route date and capacity', async ({page}) => {
  await login(page,'Supplier');
  await expect(page.locator('.incoming-orders .waiting-chip')).toHaveText(/^[1-9]\d* pending$/);
  await button(page,'My Products').click();
  await expect(page.locator('#supplier-product-form')).toHaveCount(0);
  await button(page,'Create Product').click();
  await expect(page.locator('#supplier-product-form')).toBeVisible();
  await button(page,'Incoming Orders').click();
  await page.locator('.order-review-row').filter({hasText:'Review order'}).first().click();
  await expect(page.locator('.incoming-orders form')).toBeVisible();
  await button(page,'Fill from available stock').click();
  const deliveryDay=new Date(Date.now()+86400000).toISOString().slice(0,10);
  await page.route('**/supplier/delivery-plans/eligible-orders', route => route.fulfill({
    json:[{order_id:44,area:'Dhaka',expected_delivery:deliveryDay,packs:2,retailer_name:'Test shop',retailer_id:12,retailer_address:'Test road',latitude:23.75,longitude:90.4}]
  }));
  await button(page,'Deliveries').click();
  await button(page,'Choose orders manually').click();
  const lookup = page.getByPlaceholder('Enter shop ID, e.g. LD-R-0001');
  await lookup.fill('99999');
  await expect(page.getByText('No eligible orders for this shop ID.')).toBeVisible();
  await lookup.fill('LD-R-0012');
  await expect(page.locator('.shop-result')).toContainText('Test shop');
  await expect(page.locator('.shop-result .pin-coords')).toHaveAttribute('href',/23.75%2C90.4/);
  const create = button(page,'Assign & notify driver');
  await expect(create).toBeDisabled();
  await expect(page.getByText('Select at least one order.')).toBeVisible();
  await button(page,'Select Group').click();
  await expect(page.getByText(/2 of \d+ packs selected/)).toBeVisible();
  const date = page.getByLabel('Delivery Date',{exact:true});
  await expect(date).toHaveValue(deliveryDay);
  await expect(create).toBeEnabled();
  await date.fill('2000-01-01');
  await expect(create).toBeDisabled();
  await date.fill(deliveryDay);
  await page.getByLabel('Vehicle Capacity (packs)').fill('1');
  await expect(create).toBeDisabled();
  await button(page,'Business verification').click();
  await expect(page.getByText('Trading enabled')).toBeVisible();
  await expect(page.getByText('Verification checks',{exact:true})).toBeVisible();
});

test('supplier reviews one return at a time', async ({page}) => {
  await login(page,'Supplier');
  await page.route('**/supplier/returns', route => route.fulfill({
    json:[1,2].map(id=>({id,order_id:id,receipt_id:id,quantity:1,status:'pending',requested_remedy:'replacement'}))
  }));
  await button(page,'Complaints').click();
  await expect(page.getByPlaceholder('Enter complaint ID')).toHaveCount(0);
  await button(page,'Returns').click();
  const reason = page.getByPlaceholder('Decision reason',{exact:true});
  await expect(reason).toHaveCount(0);
  await page.locator('.case-row').first().click();
  await reason.fill('First case only');
  await page.locator('.case-row').last().click();
  await expect(reason).toHaveValue('');
  await expect(page.getByLabel('Remedy',{exact:true})).toHaveCount(1);
});

test('admin reviews required documents before deciding', async ({page}) => {
  const item = {id:777,role:'supplier',verification_status:'needs_review',business_name:'Example supplier'};
  await page.route('**/admin/verification?status=needs_review', route=>route.fulfill({json:[item]}));
  await page.route('**/admin/verification/777', route=>route.fulfill({
    json:{...item,documents:[{id:1,doc_type:'trade_license',original_name:'example.pdf'}]}
  }));
  await login(page,'Admin');
  await page.locator('[data-page=verification]').click();
  await page.getByText('Example supplier',{exact:true}).click();
  const list = page.locator('.document-checklist');
  await expect(list).toContainText('Trade LicenseSubmitted');
  await expect(list).toContainText('TIN CertificateMissing');
  const approve = button(page,'Approve');
  await expect(approve).toBeVisible();
  expect((await list.boundingBox())!.y).toBeLessThan((await approve.boundingBox())!.y);

  const renewal = {...item, id:778, business_name:'Renewal case', verification_status:'approved'};
  await page.route('**/admin/verification?status=approved', route=>route.fulfill({json:[renewal]}));
  await page.route('**/admin/verification/778', route=>route.fulfill({
    json:{...renewal, mode:'production', pending_identity_update:{tin:'Example'}, documents:[]}
  }));
  await page.getByLabel('Application status').selectOption('approved');
  await page.getByText('Renewal case',{exact:true}).click();
  await expect(page.getByLabel('Issuer confirmation')).toBeVisible();
  await expect(button(page,'Approve renewal')).toBeVisible();
  await expect(approve).toHaveCount(0);
});

test('manual sign in starts blank and language names the destination', async ({page}) => {
  await page.setViewportSize({width:360,height:800});
  const toggle = page.locator('.mast-actions .language');
  await expect(toggle).toHaveText('বাংলা');
  await toggle.click();
  await expect(toggle).toHaveText('English');
  await toggle.click();
  await expect(page.locator('#auth-email')).toHaveValue('');
  await expect(page.locator('#auth-password')).toHaveValue('');
  await expect(page.locator('.demo-choices')).toHaveCount(0);
  await button(page,'Driver login').click();
  await button(page,'Back to sign in').click();
  await expect(button(page,'Sign in')).toBeVisible();
  await page.route('**/auth/registration-mode',route=>route.fulfill({json:{mode:'production'}}));
  await page.reload();
  await expect(button(page,'Register business')).toBeEnabled();
  await expect(page.locator('.demo-choices, .demo-badge')).toHaveCount(0);
});

test('mobile sign-in stays reachable without role shortcuts', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const submit = page.locator('.sign-in-form button[type=submit]');
  for (const lang of ['en','bn']) {
    if (lang === 'bn') await page.locator('.language').click();
    await page.evaluate(()=>document.fonts.ready);
    const box = (await submit.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    for (const item of await page.locator('.auth-links button, .language, .demo-choices summary').all()) {
      expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  }
  await button(page,'Switch to English').click();
  const email = page.getByLabel('Email',{exact:true});
  const password = page.getByLabel('Password',{exact:true});
  await email.fill('personal@example.com');
  await password.fill('previous entry');
  await expect(email).toHaveValue('personal@example.com');
  await expect(page.locator('.demo-roles')).toHaveCount(0);
});

test('driver form accepts Bangla numerals, preserves leading zeros and restores focus', async ({page}) => {
  await page.route('**/driver/login',route=>route.fulfill({status:401,json:{detail:'Expired'}}));
  await page.locator('.language').click();
  const driver = page.locator('.auth-links button').last();
  await driver.press('Enter');
  await expect(page.locator('.auth-title h2')).toBeFocused();
  await page.locator('#auth-phone').fill('০১৭০০০০০০০৩');
  await page.locator('#auth-password').fill('sample-password');
  const request = page.waitForRequest('**/driver/login');
  await page.locator('form button[type=submit]').click();
  expect((await request).postDataJSON()).toEqual({phone:'01700000003',password:'sample-password'});
  await expect(page.getByRole('alert')).toBeVisible();
  await page.locator('.auth-back').press('Enter');
  await expect(driver).toBeFocused();
});

test('registration waits for mode, has linked labels and production fields start empty',async ({page})=>{
  let release!:()=>void;
  const wait = new Promise<void>(resolve=>{release=resolve});
  await page.route('**/auth/registration-mode',async route=>{
    await wait;
    await route.fulfill({json:{mode:'production'}});
  });
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(page.locator('.entry-loading')).toBeVisible();
  await expect(page.locator('.sign-in-form')).toHaveCount(0);
  release();
  await button(page,'Register business').click();
  await expect(page.locator('.auth-title h2')).toBeFocused();
  for(const field of ['Phone','Area','Address']) await expect(page.getByLabel(field,{exact:true})).toHaveValue('');
  for(const method of ['invite','phone','none']){
    await page.getByLabel('Applying as').selectOption(method);
    expect(await page.locator('.registration-form input, .registration-form select').evaluateAll(fields=>
      fields.every(field=>(field as HTMLInputElement).labels?.length))).toBeTruthy();
  }
  for (const [field,value] of Object.entries({business_name:'Example shop',owner_name:'Example owner',
    email:'shop@example.com',password:'Example only 123',phone:'01700000000',address:'Example street',
    area:'Dhaka'})) await page.locator('#auth-'+field).fill(value);
  await page.route('**/auth/register',route=>route.fulfill({status:422,json:{detail:[{loc:['body','phone'],msg:'Check phone'}]}}));
  await button(page,'Create Business Account').click();
  await expect(page.locator('#auth-phone')).toBeFocused();
  await expect(page.locator('#auth-phone')).toHaveAccessibleDescription('phone: Check phone');
  await page.route('**/auth/register',route=>route.fulfill({json:{email:'shop@example.com'}}));
  await button(page,'Create Business Account').click();
  await expect(page.getByRole('status')).toContainText('Sign in to complete verification');
});

test('registration pin supports GPS, map clicks and pasted coordinates', async ({page,context})=>{
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({latitude:23.8,longitude:90.4});
  await page.setViewportSize({width:375,height:800});
  await button(page,'Register business').click();
  await button(page,'Set on map').click();
  const confirm=button(page,'Confirm shop entrance');
  await expect(confirm).toBeDisabled();
  await button(page,'Use my current location').click();
  await expect(page.locator('.pin-coords')).toContainText('23.800000');
  await expect(page.locator('.entrance-marker')).toBeVisible();
  await page.locator('.pin-map').click({position:{x:90,y:75}});
  await expect(page.locator('.pin-coords')).not.toContainText('23.800000');
  await page.getByLabel('Find a public place').fill('23.75, 90.41');
  await button(page,'Find place').click();
  await confirm.click();
  await expect(page.locator('.pin-coords')).toHaveAttribute('href',/23.75%2C90.41/);
  expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBeTruthy();
  const id=String(Date.now());
  for (const [key,value] of Object.entries({
    email:'pin'+id+'@example.com',password,business_name:'Sample Mart',owner_name:'Sample Owner',
    area:'Dhaka',address:'Sample Road 1',phone:'017'+id.slice(-8),
  })) await (key==='area' ? page.getByLabel('Confirm neighbourhood') : page.locator('#auth-'+key)).fill(value);
  const result=page.waitForResponse('**/auth/register');
  await page.locator('.registration-form [type=submit]').click();
  const response=await result;
  expect(response.request().postDataJSON().location).toEqual({latitude:23.75,longitude:90.41});
  expect(response.status()).toBe(201);
});

test('NID picker rejects corrupt PDF and crops a second page locally', async ({page,request})=>{
  await setupCamera(page,request);
  const input=page.locator('input[accept*="application/pdf"]');
  await input.setInputFiles({name:'bad.pdf',mimeType:'application/pdf',buffer:Buffer.from('bad')});
  await expect(page.locator('.pdf-portrait')).toContainText('Choose an unlocked');
  const sheet=await page.context().newPage();
  await sheet.setContent('<div style="break-after:page">first</div><div>second</div>');
  const buffer=await sheet.pdf();
  await sheet.close();
  await input.setInputFiles({name:'demo.pdf',mimeType:'application/pdf',buffer});
  await button(page,'Next page').click();
  await expect(page.locator('.pdf-pages')).toContainText('Page 2 of 2');
  const canvas=page.locator('.pdf-canvas canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box=(await canvas.boundingBox())!;
  await page.mouse.move(box.x+10,box.y+10);
  await page.mouse.down();
  await page.mouse.move(box.x+120,box.y+140,{steps:5});
  await page.mouse.up();
  await button(page,'Use cropped portrait').click();
  await expect(page.getByAltText('NID portrait preview')).toBeVisible();
  await expect(button(page,'Open selfie camera')).toBeEnabled();
});

test('driver registers by invitation, admin reviews and supplier applies an editable suggestion', async ({page,request,browser})=>{
  const headersFor=async (alias:string)=>{
    const auth=await request.post('/api/auth/login',{data:{email:alias+'@demo.lenden.invalid',password}});
    return {Authorization:'Bearer '+(await auth.json()).access_token};
  };
  const supplier=await headersFor('supplier-a');
  const day=new Date(Date.now()+86400000*2).toISOString().slice(0,10);
  for(const alias of ['retailer-a','retailer-b']){
    const headers=await headersFor(alias);
    const catalogue=await request.get('/api/catalogue/products?search=DEMO-LIME',{headers});
    const product=(await catalogue.json()).items.find((item:{sku:string})=>item.sku==='DEMO-LIME');
    const create=await request.post('/api/retailer/orders',{headers,data:{
      request_id:crypto.randomUUID(),items:[{product_id:product.id,quantity:2}],
    }});
    await expect(create).toBeOK();
    const [order]=await create.json();
    const accept=await request.post('/api/supplier/orders/'+order.id+'/fulfilment',{headers:supplier,
      data:{expected_delivery:day,items:[{item_id:order.items[0].id,confirmed_packs:2}]}});
    await expect(accept).toBeOK();
  }
  await page.setViewportSize({width:390,height:844});
  await login(page,'Supplier');
  await button(page,'Deliveries').click();
  await page.locator('.dispatch summary').click();
  const id=String(Date.now()).slice(-8);
  await page.getByLabel('Driver phone').fill('017'+id);
  await button(page,'Invite driver').click();
  const invite=await page.locator('.fleet-code code').innerText();

  await button(page,'Sign out').click();
  await button(page,'Driver login').click();
  await page.locator('.driver-join summary').click();
  for(const [key,value] of Object.entries({invite,password,name:'Driver '+id,licence:'LIC'+id,
    expires:'2036-12-31',plate:'REG'+id,capacity:'12'})){
    await page.locator('.driver-join input[name='+key+']').fill(value);
  }
  await page.locator('.driver-join input[aria-label="Profile photo"]').setInputFiles({name:'avatar.png',
    mimeType:'image/png',buffer:await page.locator('header').first().screenshot()});
  await page.locator('.driver-join input[name=licence_file]').setInputFiles({name:'licence.png',
    mimeType:'image/png',buffer:await page.locator('header').first().screenshot()});
  await button(page,'Submit for driver review').click();
  await expect(page.locator('.driver-join')).toContainText('Application submitted');
  await button(page,'Back to sign in').click();
  await login(page,'Admin');
  if(page.viewportSize()!.width<=850) await page.getByRole('button',{name:/^More(?: \d+)?$/}).click();
  await button(page,'Driver applications').click();
  const card=page.locator('.fleet article').filter({hasText:'Driver '+id});
  await expect(card.getByText('Approve driver')).toBeDisabled();
  const download=page.waitForEvent('download');
  await card.getByText('Download licence').click();
  expect((await download).suggestedFilename()).toMatch(/png$/);
  await card.getByText('Approve driver').click();
  await expect(card).toHaveCount(0);
  await button(page,'Sign out').click();
  await login(page,'Supplier');
  await button(page,'Deliveries').click();
  const suggestion=page.locator('.fleet article').filter({hasText:'Driver '+id}).filter({hasText:day}).first();
  await expect(suggestion).toContainText('Karim Traders');
  await expect(suggestion).toContainText('Rahman General Store');
  await suggestion.getByText('Use suggestion').click();
  await expect(page.getByLabel('Vehicle Capacity (packs)')).toHaveValue('12');
  await expect(button(page,'Assign & notify driver')).toBeEnabled();
  expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBeTruthy();
  const driver=await browser.newPage({viewport:{width:390,height:844}});
  try {
    await driver.goto(new URL('/login',process.env.LENDEN_UI_URL || 'http://127.0.0.1:5194').href);
    await button(driver,'Switch to English').click();
    await button(driver,'Driver login').click();
    await driver.locator('#auth-phone').fill('017'+id);
    await driver.locator('#auth-password').fill(password);
    await button(driver,'Sign In as Driver').click();
    await expect(driver.locator('.avatar img')).toBeVisible();
    await expect(driver.getByText('No routes yet. New assignments will appear here.')).toBeVisible();
    await button(page,'Assign & notify driver').click();
    await expect(page.locator('.route-feedback')).toContainText('new in-app notice');
    await expect(driver.locator('.driver-notices')).toContainText('New route',{timeout:12000});
    await expect(driver.locator('.driver-load')).toHaveCount(2);
    await expect(driver.locator('.driver-map .route-dot').first()).toBeVisible();
    expect(await driver.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBeTruthy();
    await expect(driver.getByRole('link',{name:'Navigate to shop entrance'})).toHaveCount(2);
    await driver.locator('.driver-notices button').click();
    await expect(driver.locator('.driver-notices button')).toHaveCount(0);
    await button(page,'Down').first().click();
    await expect(page.locator('.route-feedback')).toContainText('Updated stop order');
    await button(page,'Auto-Optimize Route').click();
    await expect(page.locator('.route-feedback')).toContainText('Stop order updated');
    await button(page,'Auto-Optimize Route').click();
    await expect(page.locator('.route-feedback')).toContainText('Already optimized');
    await expect(page.getByText('Issue Driver ID & OTP')).toHaveCount(0);
    await page.getByLabel('Replacement driver').selectOption({index:1});
    await button(page,'Reassign Driver').click();
    await expect(driver.locator('.avatar img')).toBeVisible();
    await expect(driver.getByText('No routes yet. New assignments will appear here.')).toBeVisible({timeout:12000});
  } finally { await driver.close(); }
});

test('supplier can filter products, export the selection and manage their picture', async ({page})=>{
  await login(page,'Supplier');
  await button(page,'My Products').click();
  const search=page.getByRole('searchbox');
  await search.fill('not-a-real-sku');
  await expect(button(page,'Export CSV')).toBeDisabled();
  await search.clear();
  await page.locator('.product-menu summary').first().click();
  await expect(button(page,'Duplicate').first()).toBeVisible();
  const download=page.waitForEvent('download');
  await button(page,'Export CSV').click();
  expect((await download).suggestedFilename()).toContain('my-products');
  await button(page,'Duplicate').first().click();
  await expect(page.locator('#supplier-product-form')).toBeVisible();
  const picture=await page.locator('.avatar').screenshot();
  await button(page,'Edit profile photo').click();
  await page.locator('.profile-dialog input[type=file]').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:picture});
  await button(page,'Save changes').click();
  await expect(page.locator('.avatar img')).toBeVisible();
  await page.reload();
  await expect(page.locator('.avatar img')).toBeVisible();
  await button(page,'Edit profile photo').click();
  await button(page,'Remove photo').click();
  await button(page,'Save changes').click();
  await expect(page.locator('.profile-dialog')).not.toBeVisible();
  await expect(page.locator('.avatar img')).toHaveCount(0);
});


test('complaint search and CSV respect the current selection',async ({page})=>{
  await login(page,'Supplier');
  await page.route('**/supplier/complaints', route=>route.fulfill({json:[
    {complaint_id:71,order_id:22,status:'open',description:'=Missing tea',replies:[],decisions:[]},
    {complaint_id:72,order_id:23,status:'resolved',description:'Damaged rice',replies:[],decisions:[]}
  ]}));
  await button(page,'Complaints').click();
  await expect(page.locator('.case-row')).toHaveCount(2);
  await page.getByRole('searchbox').fill('tea');
  await expect(page.locator('.case-row')).toHaveCount(1);
  const download=page.waitForEvent('download');
  await button(page,'Export CSV').click();
  const csv=await (await import('node:fs/promises')).readFile(await (await download).path(),'utf8');
  expect(csv).toContain("'=Missing tea");
  expect(csv).not.toContain('Damaged rice');
  await button(page,'Returns').click();
  await expect(page.getByText('No return cases.')).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('heading',{name:'Complaints',exact:true})).toBeVisible();
});

async function openPurchase(page:Page,id:number){
  await page.locator('[data-page=orders]').click();
  await page.locator('.order-summary').filter({hasText:'ORD-'+String(id).padStart(5,'0')}).first().click();
}

test('simulated advance through witnessed delivery and invoice',async ({page,request})=>{
  test.setTimeout(70000);
  page.on('dialog',async dialog=>{
    expect(dialog.type()).toBe('confirm');
    expect(dialog.message()).toContain('Confirm this transaction?');
    await dialog.accept();
  });
  async function headers(email:string){
    const response=await request.post(email==='admin@example.com'?'/api/auth/admin/login':'/api/auth/login',{data:{email,password}});
    return {Authorization:'Bearer '+(await response.json()).access_token};
  }
  const retailer=await headers('retailer-a@demo.lenden.invalid');
  const supplier=await headers('supplier-a@demo.lenden.invalid');
  const admin=await headers('admin@example.com');
  const product=(await (await request.get('/api/catalogue/products?search=DEMO-LIME',{headers:retailer})).json()).items[0];
  const order=(await (await request.post('/api/retailer/orders',{headers:retailer,data:{
    request_id:crypto.randomUUID(),items:[{product_id:product.id,quantity:2}]}})).json())[0];
  const day=new Date(Date.now()+86400000*9).toISOString().slice(0,10);
  await login(page,'Retailer');
  await openPurchase(page,order.id);
  await page.getByLabel('Advance (BDT)').fill('50');
  await page.locator('.order-sheet').getByRole('button',{name:'Nagad'}).click();
  await page.getByPlaceholder('LD42').fill('LD42');
  await button(page,'Confirm payment').click();
  await expect(page.locator('.order-sheet')).toContainText('Held');
  await page.keyboard.press('Escape');
  await expect(await request.post('/api/supplier/orders/'+order.id+'/fulfilment',{headers:supplier,
    data:{expected_delivery:day,items:[{item_id:order.items[0].id,confirmed_packs:2}]}})).toBeOK();
  await expect(await request.post('/api/supplier/delivery-plans',{headers:supplier,data:{
    driver_id:1,capacity_packs:2,area:'Dhaka',delivery_date:day,stops:[{order_id:order.id}]}})).toBeOK();
  const email='agent'+Date.now()+'@example.com';
  const create=await request.post('/api/admin/inspection-agents',{headers:admin,data:{email,password,name:'Test agent'}});
  await expect(create).toBeOK();
  await expect(await request.put('/api/admin/orders/'+order.id+'/inspection-agent',{headers:admin,data:{agent_id:(await create.json()).id}})).toBeOK();
  const driver={Authorization:'Bearer '+(await (await request.post('/api/driver/login',{data:{phone:'01700000001',password}})).json()).access_token};
  const base='/api/driver/orders/'+order.id+'/delivery/';
  for(const stage of ['on_route','arrived'])await expect(await request.put(base+'status',{headers:driver,data:{stage}})).toBeOK();
  await expect(await request.put(base+'proof',{headers:driver,data:{otp:(await (await request.post('/api/retailer/orders/'+order.id+'/delivery/otp',{headers:retailer})).json()).code,recipient:'Test shop',quantities:[{line_id:order.items[0].id,product_id:product.id,units:24}]}})).toBeOK();
  await button(page,'Sign out').click();
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill(password);
  await page.locator('form button[type=submit]').click();
  await page.getByLabel('Select order').selectOption(String(order.id));
  await page.getByLabel('Evidence').fill('Counted at shop');
  await page.getByLabel('I witnessed this delivery').check();
  await button(page,'Submit inspection').click();
  await expect(page.getByText(/Inspection recorded/)).toBeVisible();
  await button(page,'Sign out').click();
  await login(page,'Retailer');
  await openPurchase(page,order.id);
  await page.locator('.order-sheet').getByText('Complete inspection').click();
  await page.getByLabel('Evidence').fill('All goods received');
  await button(page,'Confirm receipt and issue invoice').click();
  await openPurchase(page,order.id);
  await expect(page.locator('.order-sheet')).toContainText('Released');
  await page.getByLabel('Pay now (BDT)').fill('190');
  await page.locator('.order-sheet').getByRole('button',{name:'Nagad'}).click();
  await page.getByPlaceholder('LD42').fill('LD42');
  await button(page,'Confirm payment').click();
  await expect(page.locator('.order-sheet')).toContainText('৳0.00');
  await page.keyboard.press('Escape');
  await button(page,'Invoices & payments').click();
  await page.getByRole('button',{name:/Payment history/}).click();
  await expect(page.locator('.module-three')).toContainText('INV-');
  await page.locator('.workspace-nav .avatar').click();
  await page.getByText('Privacy & Data Sharing',{exact:true}).click();
  await expect(page.getByLabel('Find supplier')).toBeVisible();
});

test('supplier sees aggregate demand map and finance navigation',async ({page})=>{
  await page.route('**/supplier/analytics/heatmap*',route=>route.fulfill({json:{min_shops_threshold:2,areas:[
    {area:'Mirpur',centre:[23.807,90.368],suppressed:false,intensity:1,distinct_shop_count:3,total_units_sold:26,movement_count:4},
    {area:'Uttara',suppressed:true}
  ]}}));
  await login(page,'Supplier');
  await button(page,'Sales heatmap').click();
  await expect(page.locator('.sales-map .sales-pin')).toHaveCount(1);
  await expect(page.getByRole('combobox',{name:'Brand',exact:true})).toBeVisible();
  await page.locator('[data-page=finance]').click();
  await expect(page.locator('.journal')).toBeVisible();
});

for(const method of ['advance_cod','advance_credit']){
test(method==='advance_cod'?'cash delivery with a simulated advance, profile and bilingual invoices':'advance credit releases automatically and takes two online instalments',async ({page,request})=>{
  test.setTimeout(70000);
  page.on('dialog',async dialog=>{
    expect(dialog.type()).toBe('confirm');
    expect(dialog.message()).toContain('Confirm this transaction?');
    await dialog.accept();
  });
  async function headers(email:string){
    const response=await request.post('/api/auth/login',{data:{email,password}});
    return {Authorization:'Bearer '+(await response.json()).access_token};
  }
  const retailer=await headers('retailer-a@demo.lenden.invalid');
  const supplier=await headers('supplier-a@demo.lenden.invalid');

  const product=(await (await request.get('/api/catalogue/products?search=DEMO-LIME',{headers:retailer})).json()).items[0];
  const order=(await (await request.post('/api/retailer/orders',{headers:retailer,data:{
    payment_method:method,request_id:crypto.randomUUID(),items:[{product_id:product.id,quantity:2}]}})).json())[0];
  const day=new Date(Date.now()+86400000*(method==='advance_cod'?11:12)).toISOString().slice(0,10);
  await expect(await request.post('/api/supplier/orders/'+order.id+'/fulfilment',{headers:supplier,
    data:{expected_delivery:day,items:[{item_id:order.items[0].id,confirmed_packs:2}]}})).toBeOK();

  await login(page,'Retailer');
  await page.locator('.profile-name').click();
  await expect(page.locator('.account-score')).toContainText('Credit standing');
  await page.keyboard.press('Escape');
  await openPurchase(page,order.id);
  const panel=page.locator('.order-sheet');
  await expect(panel.getByLabel('Advance (BDT)')).toHaveValue('48.00');
  await panel.getByRole('button',{name:'Nagad'}).click();
  await panel.getByPlaceholder('LD42').fill('LD42');
  await panel.getByRole('button',{name:'Confirm payment'}).click();
  await expect(panel).toContainText('Held');
  await page.keyboard.press('Escape');
  await expect(await request.post('/api/supplier/delivery-plans',{headers:supplier,data:{
    driver_id:1,capacity_packs:2,area:'Dhaka',delivery_date:day,stops:[{order_id:order.id}]}})).toBeOK();
  const driver={Authorization:'Bearer '+(await (await request.post('/api/driver/login',{data:{phone:'01700000001',password}})).json()).access_token};
  const base='/api/driver/orders/'+order.id+'/delivery/';
  for(const stage of ['on_route','arrived'])await expect(await request.put(base+'status',{headers:driver,data:{stage}})).toBeOK();
  await expect(await request.put(base+'proof',{headers:driver,data:{otp:(await (await request.post('/api/retailer/orders/'+order.id+'/delivery/otp',{headers:retailer})).json()).code,recipient:'Test shop',quantities:[{line_id:order.items[0].id,product_id:product.id,units:24}]}})).toBeOK();

  if(method==='advance_credit'){
    await openPurchase(page,order.id);
    await panel.getByRole('button',{name:'Confirm delivery & add stock'}).click();
    await expect(panel).toContainText('Released');
    for(const [before,payment,after] of [[192,70,122],[122,122,0]]){
      await expect(panel.locator('#cash-record')).toHaveCount(0);
      const input=panel.getByLabel('Pay now (BDT)');
      await expect(input).toHaveValue(before.toFixed(2));
      await input.fill(String(payment));
      await panel.getByRole('button',{name:'bKash'}).click();
      await panel.getByPlaceholder('LD42').fill('LD42');
      await panel.getByRole('button',{name:'Confirm payment'}).click();
      await expect(panel.locator('#current-invoice .bill-row').filter({hasText:'Balance due'})).toContainText(after.toFixed(2));
      for(const headers of [retailer,supplier]){
        const row=await (await request.get('/api/orders/'+order.id+'/summary',{headers})).json();
        expect(row.cash).toBeUndefined();
        expect(Number(row.invoice.balance_due)).toBe(after);
        expect(Number(row.balance.outstanding)).toBe(after);
      }
    }
    await expect(panel).toContainText('Paid in full');
    return;
  }
  await expect(await request.post('/api/driver/orders/'+order.id+'/cash',{headers:driver,data:{amount:192}})).toBeOK();
  await button(page,'Invoices & payments').click();
  await page.getByRole('button',{name:'ORD-'+String(order.id).padStart(5,'0')}).first().click();
  await panel.getByLabel('Cash paid (BDT)').fill('192');
  await panel.locator('#cash-record').getByRole('button',{name:/^Confirm (cash paid|driver handover)$/}).click();
  await expect(panel).toContainText('Cash confirmed');
  await panel.getByRole('button',{name:'Confirm delivery & add stock'}).click();
  await expect(panel).toContainText('Released');
  await expect(panel).toContainText('INV-');
  await expect(panel).not.toContainText(/demo|ডেমো|undefined|Invalid Date/i);
  for(const language of ['English','বাংলা']){
    const downloadPromise=page.waitForEvent('download');
    await panel.getByRole('button',{name:language+' PDF'}).click();
    const download=await downloadPromise;
    const pdf=(await import('node:fs')).readFileSync(await download.path());
    expect(pdf.subarray(0,4).toString()).toBe('%PDF');
    expect(pdf.length).toBeGreaterThan(12000);
    await download.saveAs(test.info().outputPath(language==='English'?'en.pdf':'bn.pdf'));
  }
  await page.keyboard.press('Escape');
  await button(page,'Invoices & payments').click();
  await page.getByRole('button',{name:/Payment history/}).click();
  const line=page.locator('tr').filter({hasText:'ORD-'+String(order.id).padStart(5,'0')});
  await expect(line).toContainText('Paid');
  await line.getByRole('button',{name:'View details',exact:true}).click();
  await expect(panel).toContainText('Receipt confirmed');
  await page.keyboard.press('Escape');
  await button(page,'Sign out').click();
  await login(page,'Supplier');
  await page.locator('[data-page=finance]').click();
  await page.locator('.cash-desk .order-link').filter({hasText:'ORD-'+String(order.id).padStart(5,'0')}).first().click();
  const handover=panel.getByLabel('Cash received (BDT)');
  await expect(handover).toHaveValue('192.00');
  await expect(handover).not.toBeEditable();
  await panel.locator('#cash-record').getByRole('button',{name:/^Confirm (cash paid|driver handover)$/}).click();
  await expect(panel).toContainText('Supplier received cash');
});

}

test('short retailer sidebar and inventory priority',async ({page})=>{
  await page.setViewportSize({width:1280,height:650});
  await login(page,'Retailer');
  await button(page,'Stock & receipts').click();
  await expect(button(page,'Business verification')).toBeInViewport({ratio:1});
  await expect(page.locator('.stock-tools')).toBeInViewport();
  expect((await page.locator('#stock-entry').boundingBox())!.height).toBeLessThan(210);
  await page.setViewportSize({width:1000,height:480});
  await button(page,'Business verification').focus();
  await expect(button(page,'Business verification')).toBeInViewport({ratio:1});
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('.stock-tools')).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('credit warnings use a label and a color even with a high score',async({page})=>{
  await page.route('**/api/account/standing',route=>route.fulfill({json:{
    rating:75,restricted:true,flag:'Good',warning:'Critical overdue',overdue:120,history:[],streak:0,due:120
  }}));
  await login(page,'Retailer');
  await expect(page.locator('.credit-tag')).toHaveAttribute('data-level','red');
  await page.locator('.profile-name').click();
  await expect(page.locator('.account-score')).toContainText('Critical overdue');
  await expect(page.locator('.account-score')).toContainText('Credit paused');
});


test('fresh catalogue reserves its columns before inventory loads and has a mobile dock',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await login(page,'Retailer');
  await expect(page.locator('.product-card').first()).toBeVisible();
  await expect(page.locator('.quick-scan')).toHaveCSS('position','fixed');
  expect((await page.locator('.workspace-content').boundingBox())!.width).toBeGreaterThan(1000);
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('.workspace-nav')).toBeInViewport();
  await page.getByRole('button',{name:/^More(?: \d+)?$/}).click();
  await expect(button(page,'Business verification')).toBeVisible();
  await button(page,'Invoices & payments').click();
  await expect(page.locator('.pulse')).toBeVisible();
  await expect(page.locator('#more-pages')).toBeHidden();
});
