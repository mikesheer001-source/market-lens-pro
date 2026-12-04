import {expect,test} from './market-fixture.js';

test('manual options builder computes a vertical spread and keeps it while switching tabs', async ({page}) => {
  await page.goto('./');
  const nav=page.getByRole('navigation',{name:'Primary navigation'});
  await nav.getByRole('button',{name:'Options Builder'}).click();
  const builder=page.locator('#options-builder');
  await builder.getByLabel('Underlying reference price').fill('100');
  await builder.getByLabel('Strategy preset').selectOption('Bull call debit spread');
  await builder.getByRole('button',{name:'Apply preset'}).click();
  await builder.getByLabel('Leg 1 entry').fill('2.5');
  await builder.getByLabel('Leg 2 entry').fill('1');
  await expect(builder.getByText('$150.00 debit')).toBeVisible();
  await expect(builder.getByText('$101.50',{exact:true})).toBeVisible();
  await expect(builder.getByRole('img',{name:'Profit and loss versus underlying price'})).toBeVisible();
  await nav.getByRole('button',{name:'Screener'}).click();
  await nav.getByRole('button',{name:'Options Builder'}).click();
  await expect(builder.getByLabel('Leg 1 entry')).toHaveValue('2.5');
  await expect(builder.getByText('$150.00 debit')).toBeVisible();
});

test('follows the Chart Lab ticker and restores each ticker’s own trade',async({page})=>{
  await page.goto('./');
  await page.getByRole('navigation',{name:'Primary navigation'}).getByRole('button',{name:'Chart Lab'}).click();
  const toggle=page.locator('[data-action="chart-options-toggle"]');
  await toggle.click();
  const dock=page.locator('#chart-options-dock');
  const ticker=dock.locator('[data-ob="symbol"]');
  const count=dock.locator('[data-ob="position-count"]');
  const addLeg=async(strike,premium)=>{
    await dock.getByRole('button',{name:'Buy Call',exact:true}).click();
    await dock.getByLabel('Leg 1 strike',{exact:true}).fill(strike);
    await dock.getByLabel('Leg 1 entry',{exact:true}).fill(premium);
  };
  const choose=async symbol=>{
    await page.getByRole('button',{name:/Change symbol,/}).click();
    await page.locator('#chart-symbol-all').getByRole('button',{name:symbol,exact:true}).click();
  };
  await addLeg('100','2.5');
  await choose('NVDA');
  await expect(ticker).toHaveValue('NVDA');
  await expect(ticker).toHaveAttribute('readonly','');
  await expect(count).toHaveText('0');
  await expect(page.locator('#options-pnl-readout')).toContainText('Add an Options Builder position for NVDA');
  await addLeg('150','4.2');

  await toggle.click();
  await choose('SPY');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-mode','expiry');
  await toggle.click();
  await expect(ticker).toHaveValue('SPY');
  await expect(dock.getByLabel('Leg 1 strike',{exact:true})).toHaveValue('100');
  await expect(dock.getByLabel('Leg 1 entry',{exact:true})).toHaveValue('2.5');
  await choose('NVDA');
  await expect(dock.getByLabel('Leg 1 strike',{exact:true})).toHaveValue('150');
  await expect(dock.getByLabel('Leg 1 entry',{exact:true})).toHaveValue('4.2');
});

test('the private setup link approves this browser and reloads quotes automatically', async ({page}) => {
  const expiry=new Date(Date.now()+21*86_400_000).toISOString().slice(0,10);
  const symbol='SPY'+expiry.slice(2).replaceAll('-','')+'C00500000';
  const time=new Date().toISOString();
  const initial={bid:1,ask:2,time,iv:.19};
  let enrollmentCount=0, authorization;
  await page.route('**/api/options/**', route=>{
    const request=route.request();
    const url=new URL(request.url());
    if (url.pathname.endsWith('/device')) {
      enrollmentCount++;
      expect(request.method()).toBe('POST');
      expect(request.headers()['x-options-approval']).toBe('b'.repeat(64));
      authorization=request.headers().authorization;
      expect(authorization).toMatch(/^Bearer [a-f0-9]{64}$/);
      return route.fulfill({status:204});
    }
    expect(url.searchParams.get('feed')).toBe('indicative');
    expect(request.headers().authorization).toBe(authorization);
    if (url.pathname.endsWith('/expirations')) return route.fulfill({json:{
      feed:'indicative',expirations:[expiry],underlying:{value:500,time,feed:'IEX'}}});
    if (url.pathname.endsWith('/chain')) return route.fulfill({json:{feed:'indicative',contracts:[
      {symbol,root:'SPY',type:'call',expiry,strike:500,multiplier:100,quote:initial}]}});
    return route.fulfill({json:{feed:'indicative',quotes:{[symbol]:{...initial,bid:2,ask:3}}}});
  });
  await page.goto('./#options-setup='+'b'.repeat(64));
  const builder=page.locator('#options-builder');
  const status=builder.locator('[data-ob=status]');
  await expect(status).toContainText('Alpaca indicative');
  await expect(page).not.toHaveURL(/options-setup/);
  await builder.getByRole('button',{name:'Buy',exact:true}).click();
  await expect(builder.getByLabel('Leg 1 entry')).toHaveValue('1.5');
  await expect(builder.getByText('$250.00 debit')).toBeVisible();
  await expect(builder.getByLabel('Leg 1 entry')).toHaveValue('1.5');
  await page.reload();
  await expect(builder.getByRole('button',{name:'Buy',exact:true})).toBeVisible();
  expect(enrollmentCount).toBe(1);
});

test('drags quoted legs between listed strikes and rolls to a tapped expiration', async ({page}) => {
  const expiration = days => new Date(Date.now()+days*86_400_000).toISOString().slice(0,10);
  const expirations = [expiration(21),expiration(42)];
  const time = new Date().toISOString();
  await page.route('**/api/options/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/device')) return route.fulfill({status:204});
    if (url.pathname.endsWith('/expirations')) return route.fulfill({json:{
      feed:'indicative', expirations, underlying:{value:100,time,feed:'IEX'}
    }});
    const expiry = url.searchParams.get('expiry') || expirations[0];
    const contractsFor=date=>[95,100,105,110].map(strike => ({symbol:'SPY'+date+strike,root:'SPY',
      type:'call', expiry:date, strike, multiplier:100, quote:{bid:strike===105 ? 2 : 3,ask:strike===105 ? 3 : 4,time}}));
    const contracts= url.pathname.endsWith('/snapshots') ? expirations.flatMap(contractsFor) : contractsFor(expiry);
    if(url.pathname.endsWith('/snapshots'))return route.fulfill({json:{feed:'indicative',
      quotes:Object.fromEntries(contracts.map(row=>[row.symbol,row.quote]))}});
    return route.fulfill({json:{feed:'indicative',contracts}});
  });
  await page.goto('./#options-setup='+'b'.repeat(64));
  const builder = page.locator('#options-builder');
  await expect(builder.locator('[data-ob=status]')).toContainText('4 contracts');
  await builder.getByRole('button',{name:'Buy Call',exact:true}).click();
  const ruler = builder.locator('[data-ob=ruler]');
  const marker = ruler.getByRole('button',{name:'Move leg 1 strike, 100C'});
  const bounds = await marker.boundingBox();
  const rulerBox = await ruler.boundingBox();
  expect(bounds).toBeTruthy();
  const x = bounds.x+bounds.width/2, y = bounds.y+bounds.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+rulerBox.width*.86*(5/16),y,{steps:7});
  await expect(builder.locator('[data-ob=metrics]')).toContainText('$250.00 debit');
  await page.mouse.up();
  await expect(builder.getByLabel('Leg 1 strike',{exact:true})).toHaveValue('105');
  await expect(builder.getByLabel('Leg 1 entry')).toHaveValue('2.5');
  await builder.locator('[data-expiry-day="'+expirations[1]+'"]').click();
  await expect(builder.getByLabel('Leg 1 expiry')).toHaveValue(expirations[1]);
  const rolled = ruler.getByRole('button',{name:'Move leg 1 strike, 105C'});
  await rolled.press('ArrowLeft');
  await expect(builder.getByLabel('Leg 1 strike',{exact:true})).toHaveValue('100');
  await builder.getByRole('button',{name:'Table',exact:true}).click();
  await expect(builder.getByRole('table',{name:'Scenario P&L in dollars'})).toBeVisible();
  await builder.getByRole('button',{name:'Graph',exact:true}).click();
  await expect(builder.getByRole('img',{name:'Profit and loss versus underlying price'})).toBeVisible();
});

async function gotoBuilderWithGreeks(page) {
  const expiration = new Date(Date.now()+21*86_400_000).toISOString().slice(0,10);
  const time = new Date().toISOString();
  const greeks = {delta:0.5,gamma:0.02,theta:-0.1,vega:0.4,rho:0.05};
  await page.route('**/api/options/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/device')) return route.fulfill({status:204});
    if (url.pathname.endsWith('/expirations')) return route.fulfill({json:{
      feed:'indicative',expirations:[expiration],underlying:{value:100,time,feed:'IEX'}}});
    const contracts = [95,100,105,110].flatMap(strike => ['call','put'].map(type => ({
      symbol:'SPY'+expiration+strike+type[0].toUpperCase(),root:'SPY',type,expiry:expiration,
      strike,multiplier:100,quote:{bid:3,ask:4,time,iv:0.25,greeks}})));
    if(url.pathname.endsWith('/snapshots'))return route.fulfill({json:{feed:'indicative',
      quotes:Object.fromEntries(contracts.map(row=>[row.symbol,row.quote]))}});
    return route.fulfill({json:{feed:'indicative',contracts}});
  });
  await page.goto('./#options-setup='+'b'.repeat(64));
  const builder = page.locator('#options-builder');
  await expect(builder.locator('[data-ob=status]')).toContainText('contracts');
  return builder;
}

test('sell legs are created from the quick buttons and flip the net entry to a credit', async ({page}) => {
  const builder = await gotoBuilderWithGreeks(page);
  await builder.getByRole('button',{name:'Sell Call',exact:true}).click();
  await expect(builder.getByLabel('Leg 1 side')).toHaveValue('sell');
  await expect(builder.locator('[data-ob=metrics]')).toContainText('$350.00 credit');
  await builder.getByRole('button',{name:'Sell Put',exact:true}).click();
  await expect(builder.getByLabel('Leg 2 side')).toHaveValue('sell');
  await expect(builder.locator('[data-ob=metrics]')).toContainText('$700.00 credit');
});

test('quick controls group calls and puts and the legs retain their buy and sell lanes on mobile', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const builder = await gotoBuilderWithGreeks(page);
  const buy = builder.getByRole('button',{name:'Buy Call',exact:true});
  const sell = builder.getByRole('button',{name:'Sell Put',exact:true});
  const axis = builder.locator('.options-strike-axis');
  const buttons=builder.getByRole('group',{name:'Add option legs'}).getByRole('button');
  await expect(buttons).toHaveText(['Buy Call','Sell Call','Buy Put','Sell Put']);
  const [buyCall,sellCall,buyPut,sellPut]=await buttons.evaluateAll(items=>
    items.map(button=>({accent:getComputedStyle(button).color,background:getComputedStyle(button).backgroundColor,
      action:getComputedStyle(button.firstElementChild||button).color})));
  expect(sellCall.background).toBe(buyCall.background);
  expect(buyPut.background).not.toBe(buyCall.background);
  expect(sellCall.action).toBe(sellPut.accent);
  expect(buyPut.action).toBe(buyCall.accent);
  await buy.click();
  await sell.click();
  const buyMarker = builder.locator('[data-strike-leg="0"]');
  const sellMarker = builder.locator('[data-strike-leg="1"]');
  const a = await axis.boundingBox(), b = await buyMarker.boundingBox(), s = await sellMarker.boundingBox();
  expect(b.y+b.height).toBeLessThanOrEqual(a.y);
  expect(s.y).toBeGreaterThanOrEqual(a.y+a.height);
  expect((await buy.boundingBox()).y).toBeLessThan(b.y);
  expect((await sell.boundingBox()).y).toBeLessThan(b.y);
  await builder.locator('[data-flip="0"]').click();
  await expect(builder.locator('.options-strike-lanes.sell [data-strike-leg="0"]')).toBeVisible();
  await expect(builder.locator('.options-strike-lanes.buy [data-strike-leg]')).toHaveCount(0);
  await expect(buyMarker).toHaveCSS('color',buyCall.accent);
  await expect(buyMarker).toHaveCSS('border-top-color',buyCall.accent);
  await builder.locator('[data-flip="1"]').click();
  await expect(builder.locator('.options-strike-lanes.buy [data-strike-leg="1"]')).toBeVisible();
  await expect(sellMarker).toHaveCSS('color',sellPut.accent);
  await expect(sellMarker).toHaveCSS('border-top-color',sellPut.accent);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});

test('strike chips delete only when swiped away from the axis', async ({page}) => {
  const builder = await gotoBuilderWithGreeks(page);
  await builder.getByRole('button',{name:'Buy Call',exact:true}).click();
  await builder.getByRole('button',{name:'Sell Call',exact:true}).click();
  const ruler = builder.locator('[data-ob=ruler]');
  await expect(ruler.getByRole('button',{name:/Remove leg/})).toHaveCount(0);
  const count = builder.locator('[data-ob=position-count]');
  const swipe = async (side,dy,returnToStart=false) => {
    const marker = ruler.locator('.options-strike-chip.'+side);
    await marker.scrollIntoViewIfNeeded();
    const box = await marker.boundingBox();
    const x = box.x+box.width/2, y = box.y+box.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x,y+dy,{steps:6});
    if (returnToStart) await page.mouse.move(x,y,{steps:6});
    await page.mouse.up();
  };
  await swipe('buy',60);
  await expect(count).toHaveText('2');
  await swipe('sell',-60);
  await expect(count).toHaveText('2');
  await swipe('buy',-60,true);
  await expect(count).toHaveText('2');
  await swipe('buy',-60);
  await expect(count).toHaveText('1');
  await expect(ruler.locator('.options-strike-chip.sell')).toHaveCount(1);
  await swipe('sell',60);
  await expect(count).toHaveText('0');
});

test('swiping a chip up removes it and dragging it sideways moves the strike', async ({page}) => {
  const builder = await gotoBuilderWithGreeks(page);
  await builder.getByRole('button',{name:'Buy Call',exact:true}).click();
  const ruler = builder.locator('[data-ob=ruler]');
  let marker = ruler.getByRole('button',{name:'Move leg 1 strike, 100C'});
  let bounds = await marker.boundingBox();
  let x = bounds.x+bounds.width/2, y = bounds.y+bounds.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x,y-60,{steps:5});
  await page.mouse.up();
  await expect(builder.locator('[data-ob=position-count]')).toHaveText('0');
  await expect(builder.getByText('Add legs to see your strategy payoff.')).toBeVisible();
  await builder.getByRole('button',{name:'Buy Call',exact:true}).click();
  marker = ruler.getByRole('button',{name:'Move leg 1 strike, 100C'});
  bounds = await marker.boundingBox();
  const rulerBox = await ruler.boundingBox();
  x = bounds.x+bounds.width/2; y = bounds.y+bounds.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+rulerBox.width*.86*(5/16),y,{steps:7});
  await page.mouse.up();
  await expect(builder.getByLabel('Leg 1 strike',{exact:true})).toHaveValue('105');
  await expect(builder.locator('[data-ob=position-count]')).toHaveText('1');
});

test('the chart dock rolls same-expiry trades together and supports touch editing and removal',async({page})=>{
  const now=Date.now(),time=new Date(now).toISOString();
  const dates=[7,14,21,28,35].map(days=>new Date(now+days*86_400_000).toISOString().slice(0,10));
  const [first,next,far,sparse,missing]=dates;
  let limited=false,holdFar=true,farRequested=false,releaseFar;
  const farResponse=new Promise(resolve=>{releaseFar=resolve;});
  const contracts=expiry=>(expiry===missing?[100]:expiry===sparse?[95,100,106,110]:[95,100,105,110]).map(strike=>({
    symbol:'SPY'+expiry+strike,root:'SPY',type:'call',expiry,strike,multiplier:100,
    quote:{bid:2,ask:3,time}
  }));
  await page.route('**/api/options/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/device'))return route.fulfill({status:204});
    if(url.pathname.endsWith('/expirations'))return route.fulfill({json:{
      feed:'indicative',expirations:dates,underlying:{value:100,time,feed:'IEX'}
    }});
    if(url.pathname.endsWith('/chain')){
      const expiry=url.searchParams.get('expiry');
      if(expiry===next&&!limited){
        limited=true;
        return route.fulfill({status:429,headers:{'Retry-After':'1','Access-Control-Expose-Headers':'Retry-After'},
          json:{error:'Quote rate limit reached.'}});
      }
      if(expiry===far&&holdFar){farRequested=true;await farResponse;}
      return route.fulfill({json:{feed:'indicative',contracts:contracts(expiry)}});
    }
    const quotes=Object.fromEntries(dates.flatMap(contracts).map(row=>[row.symbol,row.quote]));
    return route.fulfill({json:{feed:'indicative',quotes}});
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto('./#options-setup='+'b'.repeat(64));
  const builder=page.locator('#options-builder');
  await expect(builder.locator('[data-ob=status]')).toContainText('4 contracts');
  await builder.getByLabel('Strategy preset').selectOption('Bull call debit spread');
  await builder.getByRole('button',{name:'Apply preset'}).click();
  await page.locator('.mobile-nav [data-tab="charts"]').click();
  await page.locator('[data-action="chart-options-toggle"]').click();
  const dock=page.getByRole('complementary',{name:'Chart options builder'});
  const legDate=leg=>dock.getByLabel('Leg '+leg+' expiry',{exact:true});
  const choose=date=>dock.locator('[data-expiry-day="'+date+'"]');
  await choose(next).click();
  await expect(dock.locator('[data-ob=status]')).toContainText('will retry');
  await expect(choose(next)).toHaveAttribute('aria-pressed','true');
  await expect(legDate(1)).toHaveValue(first);
  await expect(legDate(1)).toHaveValue(next);
  await expect(legDate(2)).toHaveValue(next);

  await choose(far).click();
  await expect.poll(()=>farRequested).toBe(true);
  await choose(first).click();
  await expect(legDate(2)).toHaveValue(first);
  holdFar=false;releaseFar();
  await choose(next).click();
  await expect(legDate(1)).toHaveValue(next);
  await expect(legDate(2)).toHaveValue(next);

  await choose(sparse).click();
  await expect(legDate(1)).toHaveValue(sparse);
  await expect(legDate(2)).toHaveValue(sparse);
  await expect(dock.getByLabel('Leg 1 strike',{exact:true})).toHaveValue('100');
  await expect(dock.getByLabel('Leg 2 strike',{exact:true})).toHaveValue('106');
  await expect(dock.locator('[data-ob=status]')).toContainText('105C → 106C');
  await choose(next).click();
  await expect(legDate(2)).toHaveValue(next);
  await expect(dock.getByLabel('Leg 2 strike',{exact:true})).toHaveValue('105');

  await choose(missing).click();
  await expect(dock.locator('[data-ob=status]')).toContainText('Trade kept its original expiration');
  await expect(choose(missing)).toHaveAttribute('aria-pressed','true');
  await expect(legDate(1)).toHaveValue(next);
  await expect(legDate(2)).toHaveValue(next);
  await expect(dock.locator('[data-active-expiry]')).toHaveCount(0);
  await dock.getByRole('button',{name:'Buy Call',exact:true}).click();
  await expect(legDate(3)).toHaveValue(next);
  await expect(dock.locator('[data-active-expiry]')).toHaveCount(0);
  await dock.getByRole('button',{name:'Remove leg 3',exact:true}).click();

  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  const marker=leg=>dock.locator('[data-strike-leg="'+leg+'"] > span:nth-child(2)');
  const center=async leg=>{
    await marker(leg).scrollIntoViewIfNeeded();
    const b=await marker(leg).boundingBox();
    return {x:b.x+b.width/2,y:b.y+b.height/2};
  };
  const touch=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  await touch('touchStart',[await center(1)]);
  const editor=page.getByRole('dialog',{name:'Edit leg 2'});
  await expect(editor).toBeVisible();
  await touch('touchEnd',[]);
  await editor.getByRole('combobox',{name:'Expiration',exact:true}).selectOption(far);
  await editor.getByRole('button',{name:'Save leg'}).click();
  await expect(editor).toBeHidden();
  await expect(legDate(1)).toHaveValue(next);
  await expect(legDate(2)).toHaveValue(far);
  await expect(dock.locator('[data-ob=expiry-mode]')).toHaveText('Pick a leg date');
  await expect(dock.locator('[data-active-expiry]')).toHaveCount(2);
  await choose(first).click();
  await expect(dock.locator('[data-ob=status]')).toContainText('4 contracts');
  await expect(legDate(1)).toHaveValue(next);
  await expect(legDate(2)).toHaveValue(far);

  await choose(next).click();
  await expect(choose(next)).toHaveAttribute('aria-pressed','true');
  await choose(far).click();
  await expect(choose(far)).toHaveAttribute('data-expiry-source','');
  await expect(choose(next)).toHaveAttribute('aria-pressed','false');
  await choose(sparse).click();
  await expect(dock.locator('[data-ob=status]')).toContainText('missing a matching contract');
  await expect(legDate(2)).toHaveValue(far);
  await choose(first).click();
  await expect(legDate(2)).toHaveValue(first);
  await expect(legDate(1)).toHaveValue(next);
  await expect(dock.getByLabel('Leg 2 strike',{exact:true})).toHaveValue('105');
  await expect(choose(first)).toHaveAttribute('aria-pressed','true');
  await expect(dock.locator('[data-expiry-source]')).toHaveCount(0);
  await choose(first).click();
  await choose(far).click();
  await expect(legDate(2)).toHaveValue(far);

  const swipe=async offset=>{
    const from=await center(0);
    await touch('touchStart',[from]);
    await touch('touchMove',[{x:from.x+offset,y:from.y}]);
    await touch('touchEnd',[]);
  };
  await swipe(54);
  await expect(dock.locator('[data-ob=position-count]')).toHaveText('2');
  await swipe(-54);
  await expect(dock.locator('[data-ob=position-count]')).toHaveText('1');
  await expect(legDate(1)).toHaveValue(far);
  await expect(dock.locator('[data-active-expiry]')).toHaveCount(0);
});

test('tapping B/S on a chip flips buy to sell and flips debit to credit', async ({page}) => {
  const builder = await gotoBuilderWithGreeks(page);
  await builder.getByRole('button',{name:'Buy Call',exact:true}).click();
  await expect(builder.locator('[data-ob=metrics]')).toContainText('$350.00 debit');
  await builder.locator('[data-flip="0"]').click();
  await expect(builder.getByLabel('Leg 1 side')).toHaveValue('sell');
  await expect(builder.locator('[data-ob=metrics]')).toContainText('$350.00 credit');
});

test('payoff shows Net Greeks from live quotes', async ({page}) => {
  const builder = await gotoBuilderWithGreeks(page);
  await builder.getByRole('button',{name:'Buy Call',exact:true}).click();
  await expect(builder.locator('[data-ob=payoff-greeks]')).toContainText('Indicative Greeks');
  await expect(builder.locator('[data-ob=payoff-greeks]')).toContainText('Delta 50.00');
  await expect(builder.locator('[data-ob=greeks]')).toContainText('Delta 50.00');
});

test('moves a strike with touch on a narrow screen', async ({browser,baseURL}) => {
  const page = await browser.newPage({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await page.addInitScript(() => localStorage.setItem('market-lens-sync-disabled','1'));
  try {
    await page.goto('./');
    await page.locator('.mobile-more summary').tap();
    await page.locator('.mobile-more').getByRole('button',{name:'Options Builder'}).tap();
    const builder = page.locator('#options-builder');
    await builder.getByLabel('Underlying reference price').fill('100');
    await builder.getByRole('button',{name:'Buy Call',exact:true}).tap();
    const ruler = builder.locator('[data-ob=ruler]');
    const marker = ruler.getByRole('button',{name:'Move leg 1 strike, 100C'});
    await marker.scrollIntoViewIfNeeded();
    const bounds = await marker.boundingBox();
    const x = Math.round(bounds.x+bounds.width/2), y = Math.round(bounds.y+bounds.height/2);
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+37,y}]});
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await expect.poll(async () => Number(await builder.getByLabel('Leg 1 strike',{exact:true}).inputValue())).toBeGreaterThan(100);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  } finally {
    await page.close();
  }
});

test('dragging the group price handle shifts all manual legs together without changing actual spot',async({page})=>{
  await page.goto('./');
  await page.getByRole('navigation',{name:'Primary navigation'}).getByRole('button',{name:'Options Builder'}).click();
  const b=page.locator('#options-builder');
  await b.getByLabel('Underlying reference price').fill('100');
  await b.getByLabel('Strategy preset').selectOption('Bull call debit spread');
  await b.getByRole('button',{name:'Apply preset'}).click();
  const a=b.getByLabel('Leg 1 strike',{exact:true}),c=b.getByLabel('Leg 2 strike',{exact:true});
  const before=[Number(await a.inputValue()),Number(await c.inputValue())];
  const handle=b.getByRole('button',{name:'Move all option strikes'});
  await handle.scrollIntoViewIfNeeded();
  const box=await handle.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+50,y,{steps:8});await page.mouse.up();
  await expect.poll(async()=>Number(await a.inputValue())).toBeGreaterThan(before[0]);
  expect(Number(await c.inputValue())-Number(await a.inputValue())).toBeCloseTo(before[1]-before[0],6);
  await expect(b.getByLabel('Underlying reference price')).toHaveValue('100');
  const shifted=Number(await a.inputValue());await handle.focus();await handle.press('ArrowLeft');
  await expect.poll(async()=>Number(await a.inputValue())).toBeLessThan(shifted);
});

test('the chart dock fills edited contracts from older prices and reports failed quotes on both panels',async({page})=>{
  await page.clock.install();
  const now=Date.now();
  const expiry=new Date(now+21*86_400_000).toISOString().slice(0,10);
  const quote={bid:3,ask:4,time:new Date(now).toISOString()};
  const contracts=[98,100,103,106].map(strike=>({
    symbol:'SPY'+expiry+'C'+strike,root:'SPY',type:'call',expiry,strike,multiplier:100,quote
  }));
  const requests=[];
  let deny=false,recovered=false,hasLast=false;
  await page.route('**/api/options/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/device'))return route.fulfill({status:204});
    expect(url.searchParams.get('feed')).toBe('indicative');
    if(url.pathname.endsWith('/expirations'))return route.fulfill({json:{
      feed:'indicative',expirations:[expiry],underlying:{value:100,time:quote.time,feed:'IEX'}
    }});
    if(url.pathname.endsWith('/chain'))return route.fulfill({json:{feed:'indicative',contracts}});
    const symbols=url.searchParams.get('symbols').split(',');
    requests.push(...symbols);
    if(deny)return route.fulfill({status:502,json:{error:'Alpaca indicative quotes unavailable.'}});
    const quotes=Object.fromEntries(symbols.map(symbol=>[symbol,{
      ...(symbol!==contracts[2].symbol||recovered?{bid:5,ask:6,time:new Date(now-3*86_400_000).toISOString()}:{}),
      ...(hasLast?{last:5.25,tradeTime:new Date(now-4*86_400_000).toISOString()}:{})
    }]));
    return route.fulfill({json:{feed:'indicative',quotes}});
  });
  await page.goto('./#options-setup='+'b'.repeat(64));
  const builder=page.locator('#options-builder');
  await expect(builder.locator('[data-ob=status]')).toContainText('4 contracts');
  await page.locator('.sidebar [data-tab="charts"]').click();
  await page.locator('[data-action="chart-options-toggle"]').click();
  const dock=page.locator('#chart-options-dock');
  await dock.getByRole('button',{name:'Buy Call',exact:true}).click();
  const cell=builder.locator('[data-quote-row="0"]');
  await expect(cell).toContainText('$5.00 / $6.00');

  await dock.getByLabel('Leg 1 strike',{exact:true}).fill('103');
  await dock.getByLabel('Leg 1 strike',{exact:true}).press('Tab');
  await expect.poll(()=>requests.includes(contracts[2].symbol)).toBe(true);
  await expect(cell).toHaveText('No quote');
  await expect(builder.getByLabel('Leg 1 entry')).toHaveValue('');
  await expect(builder.locator('[data-ob=quote-status]')).toContainText('Indicative options prices unavailable');
  const readout=page.locator('#options-pnl-readout');
  await expect(readout).toHaveText('Waiting for an options price. The entry premium fills automatically.');

  hasLast=true;
  await page.clock.fastForward(21_000);
  await expect(cell).toContainText('Entry estimated from Last');
  await expect(builder.getByLabel('Leg 1 entry')).toHaveValue('5.25');
  await expect(readout).toContainText('Last entry estimate');
  await expect(readout).toContainText('Bid/ask quotes are required');

  await page.locator('.sidebar [data-tab="options"]').click();
  await expect(builder.getByLabel('Leg 1 strike',{exact:true})).toHaveValue('103');
  await expect(cell).toContainText('Entry estimated from Last');
  recovered=true;
  hasLast=false;
  await page.clock.fastForward(21_000);
  await expect(cell).toContainText('$5.00 / $6.00');
  await expect(builder.getByLabel('Leg 1 entry')).toHaveValue('5.5');
  await expect(builder.getByRole('img',{name:'Profit and loss versus underlying price'})).toBeVisible();

  deny=true;
  await page.clock.fastForward(21_000);
  await expect(cell).toHaveText('No quote');
  await expect(builder.locator('[data-ob=quote-status]')).toContainText('Alpaca indicative quotes unavailable');
  await expect(builder.getByLabel('Leg 1 entry')).toHaveValue('5.5');
  await expect(builder.locator('[data-ob=estimates]')).toContainText('Bid and ask quotes are required');
});

test('repeats expiration colors by month and fits the date and year into the dock buttons',async({page})=>{
  const now=new Date('2026-12-04T15:00:00Z');
  await page.clock.setFixedTime(now);
  const expirations=['2027-01-08','2027-01-15','2027-02-19','2027-09-17'];
  const quote={bid:2,ask:3,time:now.toISOString()};
  const contract=expiry=>({symbol:'SPY'+expiry+'C100',root:'SPY',type:'call',expiry,strike:100,multiplier:100,quote});
  await page.route('**/api/options/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/device'))return route.fulfill({status:204});
    if(url.pathname.endsWith('/expirations'))return route.fulfill({json:{
      feed:'indicative',expirations,underlying:{value:100,time:quote.time,feed:'IEX'}
    }});
    if(url.pathname.endsWith('/chain'))return route.fulfill({json:{
      feed:'indicative',contracts:[contract(url.searchParams.get('expiry'))]
    }});
    return route.fulfill({json:{feed:'indicative',quotes:Object.fromEntries(
      expirations.map(expiry=>[contract(expiry).symbol,quote]))}});
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto('./#options-setup='+'b'.repeat(64));
  await expect(page.locator('#options-builder [data-ob=status]')).toContainText('1 contracts');
  await page.locator('.mobile-nav [data-tab="charts"]').click();
  await page.locator('[data-action="chart-options-toggle"]').click();
  const dock=page.getByRole('complementary',{name:'Chart options builder'});
  const picker=dock.getByRole('group',{name:'Available expirations'});
  const dates=expirations.map(date=>picker.locator('[data-expiry-day="'+date+'"]'));
  const colors=await Promise.all(dates.map(button=>button.evaluate(node=>getComputedStyle(node).getPropertyValue('--expiry-color'))));
  expect(colors[0]).toBe(colors[1]);
  expect(colors[1]).not.toBe(colors[2]);
  expect(colors[0]).toBe(colors[3]);
  const background=button=>button.evaluate(node=>getComputedStyle(node).backgroundColor);
  expect(await background(dates[0])).not.toBe(await background(dates[1]));
  await expect(dates[0]).toHaveCSS('color','rgb(16, 21, 29)');
  await expect(dates[0]).toContainText('Jan 8');
  await expect(dates[0]).toContainText('’27');
  await expect(picker.getByText('Jan 27',{exact:true})).toHaveCount(0);
  expect(await picker.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);

  await dock.getByRole('button',{name:'Buy Call',exact:true}).click();
  await dates[2].click();
  await expect(dates[2]).toHaveAttribute('aria-pressed','true');
  await expect(dock.getByLabel('Leg 1 expiry',{exact:true})).toHaveValue(expirations[2]);
  const monthColor=await dates[2].evaluate(node=>getComputedStyle(node).backgroundColor);
  await expect(dock.locator('[data-strike-leg="0"] small')).toHaveCSS('color',monthColor);
});

for(const mobile of [false,true]){
  test('keeps dates beside the scenario slider and resizes the '+(mobile?'stacked':'side')+' options dock',async({page})=>{
    await page.setViewportSize(mobile?{width:390,height:844}:{width:1440,height:900});
    await page.goto('./');
    await page.locator((mobile?'.mobile-nav':'.sidebar')+' [data-tab="charts"]').click();
    const toggle=page.locator('[data-action="chart-options-toggle"]');
    await toggle.click();
    const dock=page.getByRole('complementary',{name:'Chart options builder'});
    const ruler=dock.getByRole('group',{name:'Strike ruler'});
    await dock.getByRole('button',{name:'Buy Call',exact:true}).click();
    const slider=dock.getByRole('slider',{name:'Scenario date'});
    const dates=dock.getByRole('group',{name:'Available expirations'});
    const expiry=new Date(Date.now()+21*86_400_000).toISOString().slice(0,10);
    await dock.getByLabel('Leg 1 expiry',{exact:true}).fill(expiry);
    await dock.getByLabel('Leg 1 strike',{exact:true}).fill('100');
    await dock.getByLabel('Leg 1 entry',{exact:true}).fill('1.25');
    const scenarioColumn=dock.locator('[data-ob=dock-date]');
    await expect(scenarioColumn.locator('output')).not.toBeEmpty();
    await expect(scenarioColumn).toHaveCSS('width','46px');
    expect(await scenarioColumn.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
    const [strikeBox,sliderBox,dateBox]=await Promise.all([ruler.boundingBox(),slider.boundingBox(),dates.boundingBox()]);
    expect(sliderBox.x).toBeGreaterThan(strikeBox.x+strikeBox.width);
    expect(dateBox.x).toBeGreaterThan(sliderBox.x+sliderBox.width);
    expect(dateBox.y).toBeLessThan(sliderBox.y+sliderBox.height);

    const grip=page.getByRole('separator',{name:'Resize Options Builder'});
    await expect(grip).toHaveAttribute('aria-orientation',mobile?'horizontal':'vertical');
    const dimension=mobile?'height':'width';
    const initial=(await dock.boundingBox())[dimension];
    const chart=await page.locator('#price-chart').elementHandle();
    const {x,y,width,height}=await grip.boundingBox();
    await page.mouse.move(x+width/2,y+height/2);
    await page.mouse.down();
    await page.mouse.move(x+width/2-(mobile?0:90),y+height/2+(mobile?90:0),{steps:6});
    await page.mouse.up();
    await expect.poll(async()=>(await dock.boundingBox())[dimension]).toBeGreaterThan(initial+65);
    expect(await chart.evaluate(node=>node.isConnected)).toBe(true);
    const expanded=(await dock.boundingBox())[dimension];
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-expanded','true');
    await expect(dock).toBeVisible();
    await expect.poll(async()=>Math.abs((await dock.boundingBox())[dimension]-expanded)).toBeLessThan(2);
    await grip.focus();
    await page.keyboard.press('Home');
    await expect.poll(async()=>Math.abs((await dock.boundingBox())[dimension]-initial)).toBeLessThan(2);
    await toggle.click();
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-expanded','false');
    await expect(dock).toBeHidden();
  });
}

test('stars and reloads a calendar near its saved deltas, then pans, zooms and shifts all dock strikes',async({page})=>{
  const days=daysAway=>new Date(Date.now()+daysAway*86_400_000).toISOString().slice(0,10);
  const dates=[days(21),days(42)];
  let reprice=false;
  const contracts=expiry=>[90,95,100,105,110].map(strike=>({
    symbol:'SPY'+expiry+strike,root:'SPY',expiry,strike,type:'call',multiplier:100,
    quote:{bid:2,ask:3,time:new Date().toISOString(),greeks:{delta:.5-(strike-(reprice?105:100))*.02}}
  }));
  await page.route('**/api/options/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/device'))return route.fulfill({status:204});
    if(url.pathname.endsWith('/expirations'))return route.fulfill({json:{feed:'indicative',
      expirations:dates,underlying:{value:100,time:new Date().toISOString(),feed:'IEX'}}});
    if(url.pathname.endsWith('/chain'))return route.fulfill({
      json:{feed:'indicative',contracts:contracts(url.searchParams.get('expiry'))}});
    return route.fulfill({json:{feed:'indicative',quotes:Object.fromEntries(
      dates.flatMap(contracts).map(row=>[row.symbol,row.quote]))}});
  });
  await page.goto('./#options-setup='+'b'.repeat(64));
  const builder=page.locator('#options-builder');
  await expect(builder.locator('[data-ob=status]')).toContainText('5 contracts');
  await builder.getByRole('button',{name:'Buy Call',exact:true}).click();
  await builder.getByRole('button',{name:'Sell Call',exact:true}).click();
  const legDate=builder.getByLabel('Leg 2 expiry',{exact:true});
  await legDate.fill(dates[1]);
  await expect(builder.locator('[data-quote-row="1"]')).toContainText('$2.00 / $3.00');
  await builder.getByRole('button',{name:'Star this trade'}).click();
  await expect(builder.getByRole('button',{name:'Unstar this trade'})).toBeVisible();
  reprice=true;
  await page.reload();
  await expect(builder.locator('[data-ob=status]')).toContainText('5 contracts');
  await builder.getByRole('combobox',{name:'Starred trade presets'}).selectOption({index:1});
  await expect(builder.locator('[data-ob=status]')).toContainText('Matched 2 of 2 legs by nearest delta');
  await expect(builder.getByLabel('Leg 1 strike',{exact:true})).toHaveValue('105');
  await expect(builder.getByLabel('Leg 2 strike',{exact:true})).toHaveValue('105');
  await expect(legDate).toHaveValue(dates[1]);
  const chips=builder.locator('.options-strike-chip small');
  expect(new Set(await chips.evaluateAll(items=>items.map(el=>getComputedStyle(el).color))).size).toBe(2);

  await page.locator('.sidebar [data-tab="charts"]').click();
  await page.locator('[data-action="chart-options-toggle"]').click();
  const dock=page.locator('#chart-options-dock');
  await expect(dock.locator('[data-active-expiry]')).toHaveCount(2);
  const grabber=dock.getByRole('button',{name:'Move all option strikes'});
  const grip=await grabber.boundingBox(),scale=await dock.locator('.options-dock-scale').boundingBox();
  await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);
  await page.mouse.down();
  await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2+scale.height*.86*.25,{steps:6});
  await page.mouse.up();
  for(const i of [1,2])await expect(dock.getByLabel('Leg '+i+' strike',{exact:true})).toHaveValue('100');

  const firstTick=dock.locator('.options-tick').first();
  const before=Number(await firstTick.textContent());
  const track=await dock.locator('[data-strike-pan]').boundingBox();
  await page.mouse.move(track.x+5,track.y+45);
  await page.mouse.down();
  await page.mouse.move(track.x+5,track.y+105,{steps:5});
  await page.mouse.up();
  await expect.poll(async()=>Number(await firstTick.textContent())).toBeGreaterThan(before);
  const zoom=dock.getByRole('slider',{name:'Strike zoom'});
  const span=async()=>Number(await dock.locator('.options-tick').last().textContent())-Number(await firstTick.textContent());
  const wide=await span();
  await zoom.fill('2');
  await expect.poll(span).toBeLessThan(wide*.6);
  await dock.getByRole('button',{name:'Reset view'}).click();
  await expect(zoom).toHaveValue('1');
});

test('zoom spaces fixed price ticks and loads farther strikes for the dock grabber',async({page})=>{
  const expiry=new Date(Date.now()+21*86_400_000).toISOString().slice(0,10);
  const time=new Date().toISOString();
  const rows=[15,...Array.from({length:17},(_,i)=>60+i*5),235].map(strike=>({
    symbol:'SPY'+expiry+strike,root:'SPY',expiry,strike,type:'call',multiplier:100,quote:{bid:2,ask:3,time}
  }));
  let loaded80=false;
  await page.route('**/api/options/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/device'))return route.fulfill({status:204});
    if(url.pathname.endsWith('/expirations'))return route.fulfill({json:{feed:'indicative',expirations:[expiry],
      underlying:{value:100,time,feed:'IEX'}}});
    if(url.pathname.endsWith('/chain')){
      const center=Number(url.searchParams.get('center')),width=Number(url.searchParams.get('width'));
      const contracts=rows.filter(row=>row.strike>=center*(1-width)&&row.strike<=center*(1+width));
      loaded80||=contracts.some(row=>row.strike===80);
      return route.fulfill({json:{feed:'indicative',contracts}});
    }
    return route.fulfill({json:{feed:'indicative',quotes:Object.fromEntries(rows.map(row=>[row.symbol,row.quote]))}});
  });
  await page.goto('./#options-setup='+'b'.repeat(64));
  await page.locator('.sidebar [data-tab="charts"]').click();
  await page.locator('[data-action="chart-options-toggle"]').click();
  const dock=page.locator('#chart-options-dock');
  await expect(dock.locator('[data-ob=status]')).toContainText('6 contracts');
  await dock.getByRole('button',{name:'Buy Call',exact:true}).click();
  await dock.getByRole('button',{name:'Sell Call',exact:true}).click();
  const zoom=dock.getByRole('slider',{name:'Strike zoom'});
  const tick=strike=>dock.locator('[data-strike-tick="'+strike+'"]');
  const gap=async()=>Math.abs((await tick(105).boundingBox()).y-(await tick(95).boundingBox()).y);
  const before=await gap();
  await zoom.fill('0.9');
  await expect.poll(gap).toBeLessThan(before);
  await expect.poll(gap).toBeGreaterThan(before*.85);
  await zoom.fill('0.5');
  await expect(tick(95)).toHaveCount(0);
  await expect(tick(80)).toBeVisible();
  await expect.poll(()=>loaded80).toBe(true);

  const grabber=dock.getByRole('button',{name:'Move all option strikes'});
  await grabber.scrollIntoViewIfNeeded();
  const start=await grabber.boundingBox(),target=await tick(80).boundingBox();
  await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
  await page.mouse.down();
  await page.mouse.move(start.x+start.width/2,target.y+target.height/2,{steps:8});
  await page.mouse.up();
  for(const i of [1,2])await expect(dock.getByLabel('Leg '+i+' strike',{exact:true})).toHaveValue('80');

  const lowerStrike=dock.locator('[data-listed-strike="15"]');
  const higherStrike=dock.locator('[data-listed-strike="235"]');
  await expect(lowerStrike).toHaveCount(0);
  await expect(higherStrike).toHaveCount(0);
  await zoom.press('Home');
  await expect(zoom).toHaveValue('0.1');
  await expect(lowerStrike).toBeVisible();
  await expect(higherStrike).toBeVisible();
  for(const i of [1,2])await expect(dock.getByLabel('Leg '+i+' strike',{exact:true})).toHaveValue('80');
});

test('shows call and put strike bars for the selected expiry in both builder layouts',async({page})=>{
  const expiries=[21,42].map(days=>new Date(Date.now()+days*86_400_000).toISOString().slice(0,10));
  const time=new Date().toISOString(),old=new Date(Date.now()-61*60_000).toISOString();
  const rows=expiries.flatMap((expiry,i)=>[
    {type:'call',strike:100,openInterest:200+800*i,quote:{bid:2,ask:3,bidSize:8,askSize:5,time}},
    {type:'put',strike:100,openInterest:100,quote:{bid:2,ask:3,bidSize:4,askSize:9,time:old}},
    {type:'call',strike:105,openInterest:null,quote:{bid:2,ask:3,time}}
  ].map(row=>({...row,root:'SPY',expiry,multiplier:100,symbol:'SPY'+expiry+row.type+row.strike})));
  await page.route('**/api/options/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/device'))return route.fulfill({status:204});
    if(url.pathname.endsWith('/expirations'))return route.fulfill({json:{
      feed:'indicative',expirations:expiries,underlying:{value:100,time,feed:'IEX'}
    }});
    if(url.pathname.endsWith('/chain'))return route.fulfill({json:{
      feed:'indicative',contracts:rows.filter(row=>row.expiry===url.searchParams.get('expiry'))
    }});
    return route.fulfill({json:{feed:'indicative',quotes:Object.fromEntries(rows.map(row=>[row.symbol,row.quote]))}});
  });
  await page.goto('./#options-setup='+'b'.repeat(64));
  const builder=page.locator('#options-builder');
  const bars=builder.locator('[data-ob=strike-bars]');
  const call=bars.locator('rect.options-strike-call');
  const put=bars.locator('rect.options-strike-put');
  await expect(bars).toBeVisible();
  await expect(call).toHaveAttribute('data-activity-count','200');
  await expect(put).toHaveAttribute('data-activity-count','100');
  expect(Number(await call.getAttribute('height'))).toBeGreaterThan(Number(await put.getAttribute('height')));

  await page.locator('.sidebar [data-tab="charts"]').click();
  await page.locator('[data-action="chart-options-toggle"]').click();
  await expect(bars).toHaveAccessibleName(/Calls left, puts right/);
  const dock=page.locator('#chart-options-dock');
  await dock.locator('[data-expiry-day="'+expiries[1]+'"]').click();
  await expect(call).toHaveAttribute('data-activity-count','1000');
  await expect(put).toHaveAttribute('data-activity-count','100');
  expect(Number(await call.getAttribute('width'))).toBeGreaterThan(Number(await put.getAttribute('width')));
  const tick=dock.locator('[data-strike-tick="100"]');
  const markBox=await call.boundingBox(),tickBox=await tick.boundingBox();
  expect(Math.abs(markBox.y+markBox.height/2-tickBox.y-tickBox.height/2)).toBeLessThan(1);
  await expect(bars).toHaveCSS('pointer-events','none');
  const mode=dock.getByRole('combobox',{name:'Strike bars'});
  await mode.selectOption('depth');
  await expect(call).toHaveAttribute('data-activity-count','5');
  await expect(put).toHaveAttribute('data-activity-count','4');
  await mode.selectOption('off');
  await expect(bars).toBeHidden();
});

test('flags a Last-based vertical credit above the spread width and recalculates with Market',async({page})=>{
  const now=new Date('2026-12-04T16:00:00Z'),expiry='2027-01-15';
  await page.clock.setFixedTime(now);
  const time=now.toISOString();
  const contracts=[
    {strike:100,bid:6.4,ask:6.6,last:7.25,tradeTime:new Date(+now-86_400_000).toISOString()},
    {strike:105,bid:2.2,ask:2.4,last:1.75,tradeTime:time}
  ].map(({strike,...quote})=>({symbol:'SPY'+expiry+'C'+strike,root:'SPY',type:'call',expiry,strike,multiplier:100,
    quote:{...quote,time}}));
  await page.route('**/api/options/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/device'))return route.fulfill({status:204});
    if(path.endsWith('/expirations'))return route.fulfill({json:{
      feed:'indicative',expirations:[expiry],underlying:{value:103,time,feed:'IEX'}
    }});
    if(path.endsWith('/chain'))return route.fulfill({json:{feed:'indicative',contracts}});
    return route.fulfill({json:{feed:'indicative',quotes:Object.fromEntries(contracts.map(row=>[row.symbol,row.quote]))}});
  });
  await page.goto('./#options-setup='+'b'.repeat(64));
  const builder=page.locator('#options-builder');
  await expect(builder.locator('[data-ob=status]')).toContainText('2 contracts');
  await builder.getByLabel('Strategy preset').selectOption('Bear call credit spread');
  await builder.getByRole('button',{name:'Apply preset'}).click();
  const pricing=builder.getByRole('combobox',{name:'Quote pricing'});
  await pricing.selectOption('last');
  await expect(builder.locator('[data-ob=plot]')).toContainText('$500.00 spread');
  await expect(builder.locator('[data-ob=metrics]')).toBeEmpty();
  await expect(builder.getByLabel('Leg 1 entry')).toHaveValue('7.25');
  await page.locator('.sidebar [data-tab="charts"]').click();
  await page.locator('[data-action="chart-options-toggle"]').click();
  await expect(page.locator('#options-pnl-readout')).toContainText('$500.00 spread');
  const dock=page.locator('#chart-options-dock');
  await dock.getByRole('combobox',{name:'Quote pricing'}).selectOption('market');
  await expect(dock.locator('[data-ob=metrics]')).toContainText('$400.00 credit');
  await expect(dock.locator('[data-ob=metrics]')).toContainText('Max loss$100.00');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-mode','expiry');
});

test('Mid, Last and Market use the selected quotes while preserving a manually entered premium',async({page})=>{
  const expiry=new Date(Date.now()+21*86_400_000).toISOString().slice(0,10);
  const time=new Date().toISOString(),tradeTime=new Date(Date.now()-25*60_000).toISOString();
  const rows=['call','put'].map(type=>({symbol:'SPY'+expiry+type,root:'SPY',type,expiry,strike:100,multiplier:100,
    quote:{bid:2,ask:4,time,last:2.8,tradeTime}}));
  await page.route('**/api/options/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/device'))return route.fulfill({status:204});
    if(url.pathname.endsWith('/expirations'))return route.fulfill({json:{feed:'indicative',expirations:[expiry],
      underlying:{value:100,time,feed:'IEX'}}});
    if(url.pathname.endsWith('/chain'))return route.fulfill({json:{feed:'indicative',contracts:rows}});
    return route.fulfill({json:{feed:'indicative',quotes:Object.fromEntries(rows.map(row=>[row.symbol,row.quote]))}});
  });
  await page.goto('./#options-setup='+'b'.repeat(64));
  await expect(page.locator('#options-builder [data-ob=status]')).toContainText('2 contracts');
  await page.locator('.sidebar [data-tab="charts"]').click();
  await page.locator('[data-action="chart-options-toggle"]').click();
  const dock=page.locator('#chart-options-dock');
  const pricing=dock.getByRole('combobox',{name:'Quote pricing'});
  const entry=i=>dock.getByLabel('Leg '+i+' entry',{exact:true});
  await expect(pricing).toHaveValue('mid');
  await dock.getByRole('button',{name:'Buy Call',exact:true}).click();
  await dock.getByRole('button',{name:'Sell Put',exact:true}).click();
  await expect(entry(1)).toHaveValue('3');
  await expect(entry(2)).toHaveValue('3');
  await expect(page.locator('#options-pnl-readout')).toContainText('Indicative Mid P&L $0.00');
  await pricing.selectOption('last');
  await expect(entry(1)).toHaveValue('2.8');
  await expect(entry(2)).toHaveValue('2.8');
  await expect(page.locator('#options-pnl-readout')).toContainText('Indicative Last P&L $0.00');
  await entry(1).fill('3.5');
  await pricing.selectOption('market');
  await expect(entry(1)).toHaveValue('3.5');
  await expect(entry(2)).toHaveValue('2');
  await expect(page.locator('#options-pnl-readout')).toContainText('Indicative Market P&L −$350.00');
  await dock.getByRole('button',{name:'Replace entries with Market'}).click();
  await expect(entry(1)).toHaveValue('4');
  await expect(entry(2)).toHaveValue('2');
});
