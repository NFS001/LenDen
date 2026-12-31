import {expect,test} from '@playwright/test';

test.use({baseURL:process.env.LENDEN_UI_URL || 'http://127.0.0.1:5194',channel:process.env.LENDEN_BROWSER});
test.skip(process.env.LENDEN_CATALOGUE==='market','Uses the isolated retailer fixture');

test.beforeEach(async({page})=>{
  await page.goto('/login');
  await page.getByRole('button',{name:'Switch to English'}).click();
  await page.fill('#auth-email','retailer-a@demo.lenden.invalid');
  await page.fill('#auth-password',process.env.LENDEN_DEMO_PASSWORD!);
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('.workspace-nav')).toBeVisible();
});

test('complaints filter by formatted order and open proof inline with the keyboard',async({page})=>{
  await page.route('**/api/complaints',r=>r.fulfill({json:[
    {complaint_id:9,order_id:11,status:'open',created_at:'2026-12-16',replies:[],
      description:'ACI Pure Atta 2 kg — Missing items — 4 units — Please check · Requested remedy · Reduce invoice balance'},
    {complaint_id:8,order_id:6,status:'resolved',created_at:'2026-12-15',replies:[],description:'TEER Fortified Soyabean Oil 1 L — Damaged bottle'},
    {complaint_id:7,order_id:4,status:'open',created_at:'2026-12-14',replies:[{message:'Please share a photo',reply_id:5,supplier_id:1}],description:'Only six units arrived.'}
  ]}));
  await page.route('**/complaints/9/quantity',r=>r.fulfill({json:{route:5,driver_name:'Hasan',otp_verified:true,
    photos:{},timeline:[],products:{1:'Atta'},quantities:[{line_id:2,product_id:1,units:12}],review:{}}}));
  await page.locator('[data-page=complaints]').click();
  const rows=page.locator('.case-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).not.toContainText('Please check');
  await page.screenshot({animations:'disabled',path:test.info().outputPath('complaints.png')});
  await page.getByRole('searchbox').fill('ORD-000১১');
  await expect(rows).toHaveCount(1);
  await rows.first().press('Enter');
  const detail=page.locator('#complaint-detail');
  await expect(detail).toContainText('Please check');
  await expect(detail).toContainText('Hasan');
  await detail.getByText('Recorded quantities').click();
  await expect(detail).toContainText('12 units');
  await page.setViewportSize({width:360,height:780});
  await expect(detail.getByText('Close without adjustment')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByRole('searchbox').fill('absent');
  await page.getByText('Clear filters').click();
  await expect(rows).toHaveCount(3);
  await expect(detail).toHaveCount(0);
});

test('refund collection opens only after handover and shows the recorded outcome',async({page})=>{
  const item={id:21,order_id:2,receipt_id:8,status:'handed_over',quantity:2,remedy:'refund',
    requested_remedy:'refund',reason:'Damaged seal',product_name:'PRAN Frooto 250 ml',decision_reason:'Damage confirmed'};
  let calls=0;
  await page.route('**/retailer/returns',r=>r.fulfill({json:[
    calls?{...item,status:'completed',reference:'REF-21-bKash',adjusted:true,refund_amount:'60',refund_method:'bKash'}:item,
    {...item,id:20,status:'pending',product_name:'Tea'}
  ]}));
  await page.route('**/retailer/returns/21/settlement',async r=>{
    expect(r.request().postDataJSON().method).toBe('bKash');
    calls++;
    await r.fulfill({json:{}});
  });
  await page.locator('[data-page=returns]').click();
  const rows=page.locator('.case-row');
  await rows.last().click();
  await expect(page.locator('[name=method]')).toHaveCount(0);
  await rows.first().click();
  await page.setViewportSize({width:390,height:830});
  const panel=page.locator('#return-detail');
  await panel.getByLabel('Refund method').selectOption('bKash');
  await page.screenshot({animations:'disabled',path:test.info().outputPath('refund.png'),fullPage:true});
  await panel.getByRole('button',{name:'Receive refund'}).click();
  await expect(panel).toContainText('REF-21-bKash');
  await expect(panel).toContainText('৳60.00');
  await expect(panel.getByText('View invoice')).toBeVisible();
  await expect(panel.locator('[name=method]')).toHaveCount(0);
  expect(calls).toBe(1);
  await page.getByRole('button',{name:'বাংলায় দেখুন'}).click();
  await expect(panel).toContainText('অনুমোদিত সমাধান');
  await expect(panel).toContainText('৬০.০০');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
