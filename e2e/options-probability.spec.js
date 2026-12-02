import {test,expect} from './market-fixture.js';
import {OPTIONS_DEVICE_KEY} from '../src/options-api.js';

test('plots all five forecast lines at the selected liquid expiries on both price charts',async({page})=>{
  const now=new Date('2026-11-28T04:25:00Z');
  const expirations=['2027-02-26','2027-03-19','2027-05-28','2027-11-26'];
  const liquidExpiry=expirations[1];
  const colors=['#ef7f96','#e5a34b','#4295ff','#22b88a','#c4a1f5'];
  await page.clock.setFixedTime(now);
  await page.addInitScript(({key,colors})=>{
    localStorage.setItem(key,'a'.repeat(64));
    window.forecastPaths={};
    const proto=CanvasRenderingContext2D.prototype;
    const stroke=proto.stroke;
    proto.stroke=function(...args){
      const color=this.strokeStyle;
      if(colors.includes(color)&&this.getLineDash().length){
        const row=this.canvas.closest('tr');
        if(row){
          window.forecastPaths[color]??=new Set();
          window.forecastPaths[color].add(row);
        }
      }
      return stroke.apply(this,args);
    };
  },{key:OPTIONS_DEVICE_KEY,colors});
  await page.route('**/api/options/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/expirations'))
      return route.fulfill({json:{feed:'indicative',expirations,underlying:{value:100}}});
    const expiry=url.searchParams.get('expiry');
    const years=(Date.parse(expiry+'T20:00:00Z')-now.getTime())/(365*86_400_000);
    const depth=expiry===liquidExpiry?30:1;
    const contracts=Array.from({length:20},(_,index)=>84+index*2).flatMap(strike=>['call','put'].map(type=>{
      const distance=type==='call'?123-strike:strike-83;
      const mid=Math.exp(-.04*years)*distance**2/80;
      return {root:'SPY',strike,type,quote:{bid:mid-.01,ask:mid+.01,
        bidSize:depth,askSize:depth,time:now.toISOString()}};
    }));
    return route.fulfill({json:{feed:'indicative',contracts}});
  });

  await page.goto('./');
  await page.locator('.sidebar [data-tab="charts"]').click();
  await page.locator('.chart-tools summary').click();
  await page.getByRole('button',{name:'Duplicate chart',exact:true}).click();
  await page.getByRole('button',{name:'New indicator'}).click();
  await page.getByRole('button',{name:'Options Probability Forecast (10/25/50/75/90%)'}).click();
  const forecast=page.locator('[data-indicator-row="optionsProbability"]');
  await expect(forecast).toContainText('15 of 15 probability levels available');
  const first=forecast.locator('.chart-options-probability-expiry').first();
  await expect(first).toContainText('3M '+liquidExpiry);
  await expect(first).toContainText('10% $119.00');
  await expect(first).toContainText('90% $87.00');
  await expect.poll(()=>page.evaluate(colors=>colors.map(color=>window.forecastPaths[color]?.size??0),colors))
    .toEqual(colors.map(()=>2));
});
