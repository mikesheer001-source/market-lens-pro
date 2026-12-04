import {test,expect} from './market-fixture.js';

test('collapses the left sidebar without replacing the chart and remembers the layout',async({page})=>{
  await page.setViewportSize({width:1200,height:900});
  await page.goto('./');
  const nav=page.getByRole('navigation',{name:'Primary navigation'});
  await nav.getByRole('button',{name:'Chart Lab'}).click();
  const chart=page.locator('#price-chart');
  await expect(chart.locator('canvas').first()).toBeVisible();
  const chartNode=await chart.elementHandle();
  const openWidth=(await chart.boundingBox()).width;
  const toggle=page.getByRole('button',{name:'Collapse left sidebar'});
  await expect(toggle).toHaveAttribute('aria-expanded','true');
  await toggle.press('Enter');
  const expand=page.getByRole('button',{name:'Expand left sidebar'});
  await expect(expand).toBeFocused();
  await expect(expand).toHaveAttribute('aria-expanded','false');
  await expect(nav).toBeHidden();
  await expect.poll(async()=>(await chart.boundingBox()).width).toBeGreaterThan(openWidth+100);
  expect(await chartNode.evaluate(node=>node.isConnected)).toBe(true);

  await page.reload();
  await expect(expand).toBeVisible();
  await expect(nav).toBeHidden();
  await page.setViewportSize({width:390,height:844});
  await expect(expand).toBeHidden();
  await expect(page.getByRole('navigation',{name:'Mobile navigation'})).toBeVisible();
  await page.setViewportSize({width:1200,height:900});
  await expand.click();
  await expect(nav).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded','true');
});

for(const width of [1440,1024,768,390]){
 test('trading workspace respects viewport grid at '+width+'px',async ({page})=>{
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.setViewportSize({width,height:900});
   await page.goto('./');
   await expect(page.getByRole('heading',{name:'Screener'})).toBeVisible();
   await expect(page.locator('.market-fact')).toContainText('VXX');
   await expect(page.locator('.market-fact')).toContainText('ALPACA');
   const check=async ()=>{
     const measurements=await page.evaluate(()=>{
       const main=document.querySelector('.main'),box=main.getBoundingClientRect();
       return {vw:innerWidth,doc:document.documentElement.scrollWidth,body:document.body.scrollWidth,left:box.left,right:innerWidth-box.right};
     });
     expect(measurements.doc,'document overflows at '+width+'px').toBeLessThanOrEqual(width+1);
     expect(measurements.body,'body overflows at '+width+'px').toBeLessThanOrEqual(width+1);
     if(width<=800)expect(Math.abs(measurements.left-measurements.right),'unbalanced content edges').toBeLessThanOrEqual(2);
   };
   await check();
   const nav=width<=800?'.mobile-nav':'.sidebar';
   await page.locator(nav+' [data-tab="charts"]').click();
   await expect(page.locator('#price-chart canvas').first()).toBeVisible();
   await check();
   await page.locator(nav+' [data-tab="backtest"]').click();
   await page.locator('[data-action="run-backtest"]').click();
   await expect(page.locator('#equity-chart canvas').first()).toBeVisible();
   await check();
   if(width<=800)await page.locator('.mobile-more summary').click();
   await page.locator(nav+' [data-tab="data"]').click();
   await expect(page.locator('[data-setting="apiBaseUrl"]')).toBeVisible();
   await check();
   if(width<=800)await page.locator('.mobile-more summary').click();
   await page.locator(nav+' [data-tab="scripts"]').click();
   await expect(page.getByRole('heading',{name:'Script Lab'})).toBeVisible();
   await expect(page.locator('#pine-editor')).toBeVisible();
   await check();
   await page.locator(nav+' [data-tab="screener"]').click();
   await page.locator('[data-option="preset"]').selectOption('volatility');
   await page.locator('[data-action="scan-universe"]').click();
   await expect(page.locator('#scan-status')).toContainText('1 match');
   await check();
   const sizes=await page.locator('.mode-switch button').evaluateAll(els=>els.map(el=>({h:el.getBoundingClientRect().height,w:el.getBoundingClientRect().width})));
   expect(sizes.every(x=>x.h>=44&&x.w>=44)).toBeTruthy();
   expect(errors).toEqual([]);
 });
}
