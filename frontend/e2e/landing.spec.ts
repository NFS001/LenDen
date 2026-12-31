import {expect,test} from '@playwright/test';

test.use({baseURL:process.env.LENDEN_UI_URL||'http://127.0.0.1:5194',channel:process.env.LENDEN_BROWSER});

test('Visitors can follow the story and reach both forms',async({page})=>{
  const requests:string[]=[];
  page.on('request',r=>{if(r.url().includes('/api/')) requests.push(r.url())});
  await page.route('**/api/**',r=>r.fulfill({json:{mode:'demo'}}));
  await page.goto('/');
  await page.getByRole('button',{name:'Switch to English'}).click();
  await expect(page.locator('h1')).toContainText('One cart.');
  await page.getByText('Explore LenDen').click();
  await expect(page.locator('#shop-story')).toBeInViewport();
  await page.locator('#shop-story summary').click();
  await expect(page.locator('#shop-story details img')).toBeVisible();
  await page.locator('header nav a[href="#supplier-story"]').click();
  await expect(page.locator('#supplier-story > .ld-screen img')).toBeVisible();
  await page.locator('#supplier-story summary').first().click();
  await expect(page.locator('#supplier-story details[open] img')).toBeVisible();
  expect(requests).toEqual([]);
  await page.locator('header a[href="/register"]').click();
  await expect(page.locator('.registration-form')).toBeVisible();
  await page.locator('header .wordmark').click();
  await expect(page.locator('.ld')).toHaveAttribute('lang','en');
  await page.locator('header a[href="/login"]').click();
  await expect(page.locator('#auth-email')).toBeVisible();
});

for(const width of [320,390,768,1280]){
  test('Static story fits both languages at '+width,async({page})=>{
    await page.setViewportSize({width,height:800});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto('/');
    for(const lang of ['bn','en']){
      await expect(page.locator('.ld')).toHaveAttribute('lang',lang);
      await page.evaluate(()=>document.fonts.ready);
      await expect(page.locator('#retailer-story .ld-screen img, #supplier-story > .ld-screen img, #delivery-story > .ld-screen img')).toHaveCount(4);
      await page.locator('footer').scrollIntoViewIfNeeded();
      for(const link of await page.locator('.ld-actions a').all())await expect(link).toBeInViewport({ratio:1});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      if(lang==='bn')await page.locator('.ld-actions button').click();
    }
  });
}

test('Route milestones light up and every story image decodes',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  const road=page.locator('#route-story');
  await expect(road.locator('.lit')).toHaveCount(0);
  await road.evaluate(el=>el.scrollIntoView({behavior:'instant',block:'center'}));
  await expect(road.locator('.lit')).toHaveCount(3);
  await page.locator('#delivery-story').evaluate(el=>el.scrollIntoView({behavior:'instant',block:'start'}));
  await expect(road.locator('.lit')).toHaveCount(4);
  await page.locator('.ld img').evaluateAll(images=>Promise.all(images.map(el=>{
    const img=el as HTMLImageElement;
    img.loading='eager';
    return img.decode();
  })));
});

test('Anonymous story stays local and never requests account data',async({page})=>{
  const unexpected:string[]=[];
  page.on('pageerror',error=>unexpected.push(error.message));
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.origin!==new URL(page.url()).origin && request.isNavigationRequest())return;
    if(url.origin!==new URL(page.url()).origin || request.headers().authorization ||
       /^\/api\//.test(url.pathname) || /\/App-.*\.js/.test(url.pathname))unexpected.push(url.pathname);
  });
  await page.addInitScript(()=>localStorage.setItem('lenden_email','private@example.invalid'));
  await page.goto('/');
  await page.locator('.ld h1').waitFor();
  await page.locator('details').evaluateAll(nodes=>nodes.forEach(n=>n.setAttribute('open','')));
  await page.locator('img').evaluateAll(elements=>Promise.all(elements.map(e=>{
    const image=e as HTMLImageElement;
    image.loading='eager';
    return image.decode();
  })));
  await expect(page.locator('body')).not.toContainText('private@example.invalid');
  expect(await page.evaluate(()=>document.querySelector('meta[name=referrer]')?.getAttribute('content'))).toBe('no-referrer');
  expect(unexpected).toEqual([]);
});

test('Shop counter photo loads above the story on phones and tablets',async({page})=>{
  await page.goto('/#shop-story');
  const photo=page.locator('#shop-story > img');
  for(const width of [360,390,768,959]){
    await page.setViewportSize({width,height:800});
    await expect(photo).toBeVisible();
    await photo.scrollIntoViewIfNeeded();
    await photo.evaluate(el=>(el as HTMLImageElement).decode());
    const box=await photo.boundingBox();
    const heading=await page.locator('#shop-story h2').boundingBox();
    expect(box!.y+box!.height).toBeLessThanOrEqual(heading!.y+1);
    expect(box!.x+box!.width).toBeLessThanOrEqual(width);
  }
});

test('Phone chapters and screenshot zoom preserve reading position and focus',async({page})=>{
  await page.setViewportSize({width:375,height:800});
  await page.goto('/');
  await page.locator('.ld-actions button').click();
  await page.getByText('Explore LenDen').click();
  await page.locator('.ld-chapters').selectOption('delivery-story');
  const link=page.locator('#delivery-story > .ld-screen').first();
  await link.focus();
  await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName('Driver’s route · 3 stops');
  await dialog.getByRole('button',{name:'Zoom'}).click();
  await dialog.locator('.ld-canvas img').evaluate(el=>(el as HTMLImageElement).decode());
  await expect.poll(()=>dialog.locator('.ld-canvas').evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
});

test('Story remains usable without browser storage',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new Error('Storage blocked')}}));
  await page.goto('/');
  await page.locator('.ld-actions button').click();
  await expect(page.locator('h1')).toContainText('One cart.');
});

for (const [path,selector] of [
  ['/login','#auth-email'], ['/admin/login','.admin-entry #auth-email'],
  ['/register','.registration-form'], ['/#retailer-story','#retailer-story'],
  ['/#supplier-story','#supplier-story'], ['/#delivery-story','#delivery-story']
]){
  test('Direct navigation and uncached reload '+path,async({page})=>{
    await page.route('**/api/**',r=>r.fulfill({json:{mode:'demo'}}));
    await page.goto(path);
    for(const reload of [false,true]){
      if(reload)await page.reload();
      await expect(page.locator(selector)).toBeVisible();
      if(path.includes('#'))await expect(page.locator(selector)).toBeInViewport();
      expect(new URL(page.url()).pathname+new URL(page.url()).hash).toBe(path);
    }
  });
}

test('Both payment notices are readable without any API',async({page})=>{
  const calls:string[]=[];
  await page.route('**/api/**',route=>{calls.push(route.request().url());return route.abort()});
  await page.goto('/#payment-story');
  const note=page.locator('#payment-story small');
  await expect(note).toBeInViewport();
  await expect(note).toContainText('আসল টাকা লেনদেন হয় না');
  await expect(note).toContainText('অনলাইন পেমেন্ট ও এসক্রোর সিমুলেশন');
  await page.locator('.ld-actions button').click();
  await expect(note).toContainText('Online payments and escrow are simulated. No real money moves.');
  await page.reload();
  await expect(note).toBeInViewport();
  expect(calls).toEqual([]);
});

test('Visitors can inspect all four roles and return to the same spot',async({page})=>{
  await page.goto('/#team-story');
  const roles=page.locator('#team-story [data-screen]');
  await expect(roles).toHaveCount(4);
  for(const [i,name] of ['stock','sales','chat','admin'].entries()){
    const link=roles.nth(i);
    await link.click();
    const image=page.locator('dialog img');
    await expect(image).toHaveAttribute('src',new RegExp('/story/'+name+'[.]webp$'));
    await image.evaluate(el=>(el as HTMLImageElement).decode());
    await page.keyboard.press('Escape');
    await expect(link).toBeFocused();
  }
});

test('Mobile and desktop both show sales and driver maps without disclosures',async({page})=>{
  for (const width of [390,1440]){
    await page.setViewportSize({width,height:844});
    await page.goto('/');
    for (const [id,file] of [['supplier','sales'],['delivery','route']]){
      const map=page.locator('#'+id+'-story > .ld-screen img');
      await map.scrollIntoViewIfNeeded();
      await expect(map).toBeInViewport();
      await map.evaluate(el=>(el as HTMLImageElement).decode());
      expect(await map.evaluate(el=>(el as HTMLImageElement).currentSrc)).toContain('/'+file+(width===390?'-mobile':'')+'.webp');
      await map.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
    }
    const driver=await page.locator('#delivery-story').boundingBox();
    const receipt=await page.locator('#receipt-story').boundingBox();
    expect(driver!.y+driver!.height).toBeLessThanOrEqual(receipt!.y+1);
  }
});

test('Cart shortcut and invoice arithmetic in both languages',async({page})=>{
  await page.goto('/');
  await page.locator('.ld-hero-copy a[href="#cart-story"]').click();
  await expect(page.locator('#cart-story')).toBeInViewport();
  await page.locator('.ld-bill').scrollIntoViewIfNeeded();
  const amounts=page.locator('.ld-bill b');
  await expect(amounts).toHaveText(['৳৪৮০','− ৳২০০','৳২৮০']);
  await page.locator('.ld-actions button').click();
  await expect(amounts).toHaveText(['৳480','− ৳200','৳280']);
});

test('The sample basket and compact technical section stay readable in both languages',async({page})=>{
  await page.goto('/');
  for (const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:width===320?670:850});
    for (const total of ['৳১,২০৯','৳1,209']){
      await page.evaluate(()=>document.fonts.ready);
      await expect(page.locator('.ld-preview strong').last()).toHaveText(total);
      await expect(page.locator('.ld-preview')).toBeInViewport({ratio:1});
      await expect(page.locator('.ld-cart-link')).toBeInViewport({ratio:1});
      await expect(page.locator('.ld-build + .ld-close')).toHaveCount(1);
      await expect(page.locator('.ld-build')).toContainText('FastAPI');
      await expect(page.locator('.ld-build a[href="https://github.com/NFS001/LenDen"]')).toBeVisible();
      await page.locator('.ld-actions button').click();
    }
  }
});

test('Delivery count, ledger explanation and accessible preview with reduced motion',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/#receipt-story');
  const bottles=page.locator('.ld-bottles svg');
  await expect(bottles).toHaveCount(24);
  const fills=await bottles.evaluateAll(items=>items.map(item=>getComputedStyle(item).fill));
  expect(fills.filter(color=>color===fills[0])).toHaveLength(23);
  expect(fills[23]).not.toBe(fills[0]);
  await expect(page.locator('.ld-bottles')).toContainText('১টি ক্ষতিগ্রস্ত');
  await expect(page.locator('.ld-bill b')).toHaveText(['৳৪৮০','− ৳২০০','৳২৮০']);
  await page.locator('.ld-actions button').click();
  await expect(page.locator('#receipt-story')).toContainText('23 sellable');
  await expect(page.locator('#receipt-story')).toContainText('৳480 bill unchanged');
  await expect(page.locator('.ld-hero-photo')).toHaveCSS('transform','none');
  await page.locator('#receipt-story .ld-screen').click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'Zoom'}).click();
  await expect(dialog.locator('img')).toHaveClass('ld-zoom');
  await dialog.getByRole('button',{name:'Fit'}).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('.ld-build dt')).toHaveText(['Architecture','Live messaging','Testing']);
});


test('Mobile visitors can jump to the source and identify each contribution',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content',/lenden-preview\.jpg$/);
  await page.locator('.ld-footline a').click();
  await expect(page.locator('#build-story h2')).toBeInViewport();
  await expect(page.locator('.ld-team a.ld-source')).toHaveCount(4);
  await expect(page.locator('.ld-team a[href*="linkedin.com"]')).toHaveCount(2);
  await page.locator('.ld-actions button').click();
  await expect(page.locator('.ld-build h2')).toHaveText('Behind the product');
  await expect(page.locator('.ld-chapters')).toHaveValue('build-story');
});

test('Failed role previews give visitors a working retry and direct link',async({page})=>{
  await page.route('**/story/admin.webp',route=>route.abort(),{times:1});
  await page.goto('/#team-story');
  await page.locator('.ld-actions button').click();
  await page.locator('#team-story [data-screen]').last().click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('link')).toHaveAttribute('href',/admin\.webp$/);
  await dialog.getByRole('button',{name:'Try again'}).click();
  await expect(dialog.getByRole('button',{name:'Zoom'})).toBeEnabled();
  await dialog.locator('img').evaluate(el=>(el as HTMLImageElement).decode());
});
