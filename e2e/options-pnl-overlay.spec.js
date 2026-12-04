import {test,expect} from './market-fixture.js';

async function configure(page,choices){
  await page.locator('.chart-tools summary').click();
  await page.getByRole('button',{name:'Workspace tools & overlays',exact:true}).click();
  const dialog=page.locator('#chart-workspace-dialog');
  for(const [key,enabled] of Object.entries(choices))
    await dialog.locator('[data-chart-workspace-choice="'+key+'"]').setChecked(enabled);
  await dialog.getByRole('button',{name:'Apply visibility'}).click();
}
const optionRow=page=>page.locator('#chart-lab-panel [data-chart-workspace-row="options"]');
const optionsPanel=page=>page.locator('#chart-workspaces > [data-workspace-section="options"]');

test('anchors the sideways payoff to the scenario date and keeps the dot at the latest price',async({page})=>{
  test.setTimeout(90_000);
  const now=new Date('2026-11-28T04:25:00Z');
  await page.clock.setFixedTime(now);
  await page.addInitScript(()=>{
    const proto=CanvasRenderingContext2D.prototype;
    const begin=proto.beginPath,line=proto.lineTo,stroke=proto.stroke,fill=proto.fill,arc=proto.arc,label=proto.fillText,rect=proto.fillRect;
    const paths=new WeakMap();
    const colors=['#49d79d','#f08b82'];
    const fillColors=['#267659','#9b4848'];
    window.payoffDrawing={colors:{},fills:{},dot:null,anchor:null,dates:{}};
    proto.fillRect=function(x,y,w,h){
      if(['#57d8ad','#f1969e'].includes(this.fillStyle)&&this.canvas.closest('#price-chart'))
        window.payoffDrawing.latestCandleX=(x+w/2)/this.canvas.width;
      return rect.call(this,x,y,w,h);
    };
    proto.beginPath=function(){paths.set(this,[]);return begin.call(this);};
    proto.lineTo=function(x,y){
      const path=paths.get(this);
      if(path&&(colors.includes(this.strokeStyle)||this.strokeStyle==='#547164'||fillColors.includes(this.fillStyle)))path.push(x);
      return line.call(this,x,y);
    };
    proto.fill=function(...args){
      const path=paths.get(this);
      if(path?.length&&fillColors.includes(this.fillStyle)&&this.canvas.closest('#price-chart'))
        window.payoffDrawing.fills[this.fillStyle]=Math.max(...path)-Math.min(...path);
      return fill.apply(this,args);
    };
    proto.stroke=function(...args){
      const path=paths.get(this),width=this.canvas.clientWidth;
      if(path?.length&&width&&this.canvas.closest('#price-chart')){
        if(this.strokeStyle==='#547164')window.payoffDrawing.anchor=path[0]/width;
        else window.payoffDrawing.colors[this.strokeStyle]=Math.min(...path)/width;
      }
      return stroke.apply(this,args);
    };
    proto.arc=function(x,y,r,...args){
      if(r===4&&colors.includes(this.fillStyle)&&this.canvas.closest('#price-chart'))
        window.payoffDrawing.dot={x:x/this.canvas.clientWidth,y};
      return arc.call(this,x,y,r,...args);
    };
    proto.fillText=function(value,...args){
      if(this.canvas.closest('#price-chart')){
        if(['P&L at expiry','Modeled P&L'].includes(value))window.payoffDrawing.title=value;
        if(/^Dec \d+$/.test(value)&&this.fillStyle==='#edf2f8'){
          const transform=this.getTransform(),center=args[0]+this.measureText(value).width/2;
          window.payoffDrawing.dates[value]=(transform.e+transform.a*center)/this.canvas.width;
        }
      }
      return label.call(this,value,...args);
    };
  });
  const expiry='2026-12-19';
  const unquotedExpiry='2026-12-26';
  const quoteTime=new Date(now.getTime()-3*86_400_000).toISOString();
  const symbols=['SPY'+expiry+'C100','SPY'+expiry+'C105'];
  const bars=[99,102,110].map((close,index)=>({
    t:new Date(Date.UTC(2026,10,24+index,21)).toISOString(),
    o:close-.5,h:close+1,l:close-1,c:close,v:10000+index
  }));
  await page.route('**/api/stocks/scan?**',route=>route.fulfill({json:{
    source:'alpaca',feed:'iex',requested:1,returned:1,missing:[],bars:{SPY:bars},
    freshness:{expected:bars.at(-1).t.slice(0,10)}
  }}));
  await page.route('**/api/options/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/device'))return route.fulfill({status:204});
    if(url.pathname.endsWith('/expirations'))return route.fulfill({json:{
      feed:'indicative',expirations:[expiry],underlying:{value:100,time:quoteTime,feed:'IEX'}
    }});
    if(url.pathname.endsWith('/chain'))return route.fulfill({json:{feed:'indicative',contracts:[
      {symbol:symbols[0],root:'SPY',type:'call',expiry,strike:100,multiplier:100,quote:{bid:2,ask:3,time:quoteTime}},
      {symbol:symbols[1],root:'SPY',type:'call',expiry,strike:105,multiplier:100,quote:{bid:1,ask:2,time:quoteTime}}
    ]}});
    if(url.pathname.endsWith('/snapshots'))return route.fulfill({json:{feed:'indicative',quotes:{
      [symbols[0]]:{bid:2,ask:3,time:quoteTime},[symbols[1]]:{bid:1,ask:2,time:quoteTime}
    }}});
    return route.fulfill({status:404,json:{error:'Unexpected options request'}});
  });

  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('./#options-setup='+'b'.repeat(64));
  const builder=page.locator('#options-builder');
  await expect(builder.locator('[data-ob=status]')).toContainText('2 contracts');
  await builder.getByLabel('Underlying reference price').fill('100');
  await builder.getByLabel('Strategy preset').selectOption('Bull call debit spread');
  await builder.getByRole('button',{name:'Apply preset'}).click();
  await expect(builder.getByLabel('Leg 1 entry')).toHaveValue('2.5');
  await expect(builder.getByLabel('Leg 2 entry')).toHaveValue('1.5');

  await page.locator('.sidebar [data-tab="charts"]').click();
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-pnl-status','off');
  await configure(page,{options:true,optionsPnl:true});
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-pnl-status','ready');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-workspace-option-pnl-breakevens','1');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-pnl-breakevens','[101]');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-mode','expiry');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-date',expiry);
  const dateAligned=label=>page.evaluate(label=>{
    const {anchor,dates}=window.payoffDrawing;
    return Math.abs(dates[label]-anchor)<.035;
  },label);
  await expect.poll(()=>dateAligned('Dec 19')).toBe(true);
  await expect.poll(()=>page.evaluate(()=>{
    const {anchor,colors,dot}=window.payoffDrawing;
    return anchor>0&&anchor<1&&colors['#49d79d']>=anchor&&colors['#f08b82']>=anchor&&dot?.x>=anchor;
  })).toBe(true);
  await expect.poll(()=>page.evaluate(()=>{
    const {fills}=window.payoffDrawing;
    return fills['#267659']>0&&fills['#9b4848']>0;
  })).toBe(true);
  await expect(page.locator('#options-pnl-readout')).toContainText('Expiry +$400.00 at $110.00');
  await expect(page.locator('#options-pnl-readout')).toContainText('Indicative Mid P&L $0.00 as of');

  const crosshairPnl=page.locator('#price-chart .chart-payoff-crosshair');
  const hoverPayoffPrice=async (fraction,nearBottom=false)=>{
    const box=await crosshairPnl.locator('..').boundingBox();
    const {y}=await page.evaluate(()=>window.payoffDrawing.dot);
    await page.mouse.move(box.x+box.width*fraction,box.y+(nearBottom?box.height-5:y));
  };
  await hoverPayoffPrice(.8);
  await expect(crosshairPnl).toHaveText('Expiry P&L +$400.00 · Dec 19');
  await expect(crosshairPnl).toBeVisible();
  await hoverPayoffPrice(.4,true);
  await expect(crosshairPnl).toHaveText('Expiry P&L −$100.00 · Dec 19');
  await page.locator('.chart-page-heading h1').hover();
  await expect(crosshairPnl).toBeHidden();

  await optionRow(page).getByRole('button',{name:'Open builder'}).click();
  const workspaceBuilder=optionsPanel(page).locator('#options-builder');
  await workspaceBuilder.getByLabel('Leg 1 entry').fill('3.5');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-pnl-breakevens','[102]');
  await workspaceBuilder.getByLabel('Leg 1 quantity').fill('2');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-pnl-breakevens','[102.75]');
  await expect(page.locator('#options-pnl-readout')).toContainText('Expiry +$950.00 at $110.00');

  await workspaceBuilder.getByLabel('Leg 2 expiry').fill(unquotedExpiry);
  await workspaceBuilder.getByLabel('Leg 2 entry').fill('1.5');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-pnl-status','missing-live-quotes');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-mode','modeled');
  await expect(page.locator('#options-pnl-readout')).toContainText('Bid/ask quotes');
  await workspaceBuilder.getByLabel('Leg 2 expiry').fill(expiry);
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-pnl-status','ready');
  const dockToggle=page.locator('#chart-lab-panel').getByRole('button',{name:'Options Builder',exact:true});
  await dockToggle.click();
  const date=page.locator('#chart-options-dock').getByRole('slider',{name:'Scenario date'});
  await date.press('Home');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-mode','modeled');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-date','2026-11-27');
  await expect(page.locator('#options-pnl-readout')).toContainText('Modeled −$200.00 at $110.00');
  await expect.poll(()=>page.evaluate(()=>window.payoffDrawing.title)).toBe('Modeled P&L');
  await expect.poll(()=>page.evaluate(()=>{
    const {anchor,latestCandleX}=window.payoffDrawing;
    return Math.abs(anchor-latestCandleX);
  })).toBeLessThan(.012);
  await hoverPayoffPrice(.7);
  await expect(crosshairPnl).toContainText(/^Modeled P&L .*Nov 27$/);
  const todayAnchor=await page.evaluate(()=>window.payoffDrawing.anchor);
  const readout=page.locator('#options-pnl-readout');
  const todayPnl=(await readout.textContent()).split(' at ')[0];
  const todayTime=await date.getAttribute('aria-valuetext');
  await date.fill('50');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-date','2026-12-08');
  await expect(readout).not.toContainText(todayPnl);
  await expect(date).not.toHaveAttribute('aria-valuetext',todayTime);
  const midTime=await date.getAttribute('aria-valuetext');
  await date.fill('50.1');
  await expect(date).toHaveValue('50.1');
  await expect(date).not.toHaveAttribute('aria-valuetext',midTime);
  await expect.poll(()=>page.evaluate(()=>window.payoffDrawing.anchor)).toBeGreaterThan(todayAnchor+.04);
  const midAnchor=await page.evaluate(()=>window.payoffDrawing.anchor);
  await date.press('End');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-mode','expiry');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-date',expiry);
  await expect.poll(()=>page.evaluate(()=>window.payoffDrawing.anchor)).toBeGreaterThan(midAnchor+.04);
  const dockBuilder=page.locator('#chart-options-dock');
  await dockBuilder.getByText('Pricing assumptions',{exact:true}).click();
  await dockBuilder.getByLabel('Fallback IV (%)').fill('0');
  await expect(date).toBeDisabled();
  await dockBuilder.getByLabel('Fallback IV (%)').fill('25');
  await expect(date).toBeEnabled();
  await dockBuilder.getByLabel('Leg 1 expiry').fill(unquotedExpiry);
  await dockBuilder.getByLabel('Leg 2 expiry').fill(unquotedExpiry);
  await dockBuilder.getByLabel('Leg 1 entry').fill('3.5');
  await dockBuilder.getByLabel('Leg 2 entry').fill('1.5');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-date',unquotedExpiry);
  await expect.poll(()=>dateAligned('Dec 26')).toBe(true);
  const width=page.locator('#price-chart').getByRole('slider',{name:'Resize P&L overlay'});
  await expect(width).toBeVisible();
  await expect(width).toHaveCSS('width','18px');
  await width.press('Home');
  await expect(width).toHaveAttribute('aria-valuenow','5');
  const profitWidth=()=>page.evaluate(()=>window.payoffDrawing.fills['#267659']);
  await expect.poll(profitWidth).toBeLessThan(12);
  await expect(width).toBeVisible();
  const narrow=await profitWidth();
  const grip=await width.boundingBox();
  const x=grip.x+grip.width/2,y=grip.y+grip.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+65,y,{steps:6});
  await page.mouse.up();
  await expect.poll(profitWidth).toBeGreaterThan(narrow+25);
  await width.dblclick();
  await expect(width).toHaveAttribute('aria-valuenow','100');
  await width.press('End');
  await expect(width).toHaveAttribute('aria-valuetext','200 percent of default width');
  await expect.poll(profitWidth).toBeGreaterThan(narrow+50);
  await configure(page,{optionsPnl:false});
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-pnl-status','off');
  await expect(page.locator('#price-chart')).toHaveAttribute('data-options-payoff-mode','off');
  await expect(page.locator('#options-pnl-readout')).toBeHidden();
  await expect(width).toBeHidden();
  await configure(page,{optionsPnl:true});
  await expect(page.locator('#price-chart .chart-payoff-resize')).toHaveAttribute('aria-valuenow','200');
  expect(errors).toEqual([]);
});
