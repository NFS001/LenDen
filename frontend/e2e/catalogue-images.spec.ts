import {test,expect} from '@playwright/test';

test.use({channel:process.env.LENDEN_BROWSER});
test('catalogue decodes hosted product images and falls back on failure',async({page})=>{
  const path='/products/market/frooto.webp';
  const src='https://fbzelesjtpmahaaeiwvb.supabase.co/storage/v1/object/public/lenden-public'+path;
  const product={id:1,name:'Frooto',sku:'FROOTO',brand:'PRAN',category:'Juice',price_per_pack:100,
    minimum_packs:1,units_per_pack:6,available_packs:10,offers:[],image_path:path};
  await page.addInitScript(()=>localStorage.setItem('lenden_token','fixture.'+btoa(JSON.stringify({role:'retailer',sub:'1'}))+'.fixture'));
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url()).pathname;
    const json=url==='/api/catalogue/filters'?{categories:[],suppliers:[],service_areas:[],brands:[]}:url.startsWith('/api/activity')?{items:[],badges:[],unread:0}:url==='/api/account/profile'?{name:'Shop'}:url==='/api/verification/status'?{verified:true,id:1,represents_id:null}:
      url==='/api/catalogue/products'?{items:[product],total:1}:
      url==='/api/auth/registration-mode'?{mode:'demo'}:{history:[],items:[],badges:[]};
    return route.fulfill({json});
  });
  await page.goto(process.env.LENDEN_UI_URL||'http://127.0.0.1:5194');
  const image=page.locator('#product-1 .product-photo img');
  await image.scrollIntoViewIfNeeded({timeout:12000});
  await expect(image).toHaveAttribute('src',src);
  await image.evaluate((el:HTMLImageElement)=>el.decode());
  await page.route(src,route=>route.abort());
  await page.reload();
  await image.scrollIntoViewIfNeeded({timeout:12000});
  await expect(image).toHaveAttribute('src','/image-placeholder.svg');
  await image.evaluate((el:HTMLImageElement)=>el.decode());
});
