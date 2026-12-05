import {test,expect} from './market-fixture.js';
import {chooseSymbol} from './chart-symbol.js';

test('charts ticker ratios from overlapping prices and returns to a single ETF',async({page})=>{
  const rows={
    QQQ:[['2026-11-27',450],['2026-11-30',480],['2026-12-01',500]],
    SPY:[['2026-11-30',600],['2026-12-02',625]]
  };
  await page.route('**/api/stocks/scan?**',route=>route.fulfill({json:{
    feed:'iex',bars:{SPY:rows.SPY.map(([date,c])=>({t:date+'T21:00:00Z',o:c,h:c,l:c,c}))}
  }}));
  await page.route('**/api/stocks/bars?**',async route=>{
    const {searchParams}=new URL(route.request().url());
    if(searchParams.get('symbol')!=='QQQ')return route.fallback();
    await route.fulfill({json:{bars:rows.QQQ.map(([date,c])=>({t:date+'T21:00:00Z',o:c,h:c,l:c,c})),feed:'iex'}});
  });
  await page.route('**/api/stocks/intraday?**',async route=>{
    const {searchParams}=new URL(route.request().url());
    const bars=rows[searchParams.get('symbol')];
    await route.fulfill({json:{feed:'iex',bars:bars.map(([,c],i)=>({
      t:'2026-11-'+(i===0?'27':'30')+'T14:30:00Z',o:c,h:c,l:c,c
    })).slice(0,2)}});
  });
  await page.goto('./');
  await page.locator('.sidebar [data-tab="charts"]').click();
  const ticker=page.locator('.chart-ticker');
  const query=page.getByRole('searchbox',{name:'Search chart symbols'});
  const readout=page.locator('#chart-ohlc-readout');
  await ticker.click();
  await query.fill(' qqq / spy ');
  await query.press('Enter');
  await expect(ticker).toHaveAttribute('data-symbol','QQQ/SPY');
  await expect(readout).toContainText('C 0.800000');
  await expect(page.locator('.chart-data')).toContainText('1 D bars');
  await expect(page.locator('.chart-options-toggle')).toHaveCount(0);
  await expect(page.locator('#price-chart canvas').first()).toBeVisible();
  await page.locator('[data-timeframe="15m"]').click();
  await expect(readout).toContainText('C 0.768000');
  await ticker.click();
  await query.fill('SPY/QQQ');
  await page.getByRole('button',{name:'Chart SPY/QQQ'}).click();
  await expect(readout).toContainText('C 1.302083');
  await chooseSymbol(page,'SPY');
  await expect(ticker).toHaveAttribute('data-symbol','SPY');
  await expect(page.locator('.chart-options-toggle')).toBeVisible();
});
