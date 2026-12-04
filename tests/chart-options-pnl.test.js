import assert from 'node:assert/strict';
import test from 'node:test';
import {chartOptionsPnl,chartOptionsPayoff} from '../src/chart-options-pnl.js';
import {MIN_PAYOFF_SIZE,optionsPayoffPrimitive,payoffDateBracket,payoffPlotWidth,payoffSizeForWidth} from '../src/options-payoff-chart.js';

const now=Date.parse('2026-11-27T00:00:00Z');
const expiry='2026-12-18';
const quote=(bid,ask,time=now)=>({bid,ask,time:new Date(time).toISOString()});
const position=()=>({symbol:'SPY',feed:'opra',fee:0,packagePremium:null,legs:[
  {symbol:'SPY-C100',side:'buy',type:'call',strike:100,expiry,quantity:1,entry:2.5,multiplier:100,root:'SPY',quote:quote(2,3)},
  {symbol:'SPY-C105',side:'sell',type:'call',strike:105,expiry,quantity:1,entry:1.5,multiplier:100,root:'SPY',quote:quote(1,2)}
]});
const bars=[99,102,110].map((close,index)=>({time:'2026-11-'+String(24+index).padStart(2,'0'),close}));

test('plots exact expiration P&L, conservative live liquidation P&L and breakeven from live quotes',()=>{
  const result=chartOptionsPnl(position(),'SPY',bars,now);
  assert.equal(result.status,'ready');
  assert.deepEqual(result.points.map(point=>point.pnl),[-100,100,400]);
  assert.deepEqual(result.breakevens,[101]);
  assert.equal(result.markPnl,-100);
  assert.equal(result.feed,'opra');
});

test('premium, quantity and fees changes recalculate payoff and breakeven',()=>{
  const changed=position();
  changed.legs[0].entry=3.5;
  let result=chartOptionsPnl(changed,'SPY',bars,now);
  assert.deepEqual(result.breakevens,[102]);
  assert.deepEqual(result.points.map(point=>point.pnl),[-200,0,300]);
  changed.legs[0].quantity=2;
  result=chartOptionsPnl(changed,'SPY',bars,now);
  assert.deepEqual(result.breakevens,[102.75]);
  assert.deepEqual(result.points.map(point=>point.pnl),[-550,-150,950]);
  changed.fee=0.65;
  result=chartOptionsPnl(changed,'SPY',bars,now);
  assert.ok(Math.abs(result.breakevens[0]-102.75975)<1e-9);
});

test('net package premium is respected instead of per-leg entry premiums',()=>{
  const selected=position();
  selected.packagePremium=-50;
  const result=chartOptionsPnl(selected,'SPY',bars,now);
  assert.deepEqual(result.points.map(point=>point.pnl),[50,250,550]);
  assert.equal(result.markPnl,50);
});

test('uses older bid/ask quotes and rejects missing or invalid prices',()=>{
  const selected=position();
  selected.legs[1].quote=null;
  assert.equal(chartOptionsPnl(selected,'SPY',bars,now).status,'missing-live-quotes');
  const olderQuoteTime=now-3*86_400_000;
  selected.legs[1].quote=quote(1,2,olderQuoteTime);
  const result=chartOptionsPnl(selected,'SPY',bars,now);
  assert.equal(result.status,'ready');
  assert.equal(result.quoteTime,olderQuoteTime);
  assert.equal(result.markPnl,-100);
  selected.legs[1].quote=quote(1,2,now);
  selected.legs[1].quote.bid=3;
  assert.equal(chartOptionsPnl(selected,'SPY',bars,now).status,'missing-live-quotes');
});

test('mixed expirations show only the real live mark and never model an expiry curve',()=>{
  const selected=position();
  selected.legs[1].expiry='2026-12-19';
  const result=chartOptionsPnl(selected,'SPY',bars,now);
  assert.equal(result.status,'mixed-expirations');
  assert.equal(result.available,false);
  assert.equal(result.markPnl,-100);
  assert.deepEqual(result.points,[]);
  assert.deepEqual(result.breakevens,[]);
});

test('rejects wrong-symbol, empty, invalid-premium and expired positions',()=>{
  const selected=position();
  assert.equal(chartOptionsPnl(selected,'QQQ',bars,now).status,'symbol-mismatch');
  assert.equal(chartOptionsPnl({...selected,legs:[]},'SPY',bars,now).status,'no-position');
  selected.legs[0].entry=null;
  assert.equal(chartOptionsPnl(selected,'SPY',bars,now).status,'missing-premium');
  selected.packagePremium=0;
  selected.legs[0].expiry='2026-11-20';
  selected.legs[1].expiry='2026-11-20';
  assert.equal(chartOptionsPnl(selected,'SPY',bars,now).status,'expired');
});

test('sideways expiry payoff uses entry prices and keeps working when a closing quote is unavailable',()=>{
  const snapshot=position();
  snapshot.legs[1].quote=null;
  const curve=chartOptionsPayoff(snapshot,'SPY',now);
  assert.equal(curve.mode,'expiry');
  assert.deepEqual(curve.breakevens,[101]);
  assert.deepEqual([99,101,110].map(curve.pnlAt),[-100,0,400]);
  assert.equal(chartOptionsPnl(snapshot,'SPY',bars,now).status,'missing-live-quotes');
});

test('the scenario date reprices the chart curve and supports mixed expirations',()=>{
  const snapshot=position();
  const terminal=chartOptionsPayoff(snapshot,'SPY',now);
  snapshot.scenario={time:0};
  const today=chartOptionsPayoff(snapshot,'SPY',now);
  assert.equal(today.mode,'modeled');
  assert.equal(today.date,now);
  snapshot.scenario.time=50.1;
  assert.equal(chartOptionsPayoff(snapshot,'SPY',now).date,Math.round(now+.501*(terminal.date-now)));
  snapshot.scenario.time=-10;
  assert.equal(chartOptionsPayoff(snapshot,'SPY',now).date,now);
  snapshot.scenario.time=110;
  assert.equal(chartOptionsPayoff(snapshot,'SPY',now).date,terminal.date);
  assert.notEqual(today.pnlAt(110),terminal.pnlAt(110));
  snapshot.legs[1].expiry='2026-12-19';
  snapshot.legs[1].quote=null;
  snapshot.scenario.time=100;
  const firstExpiry=chartOptionsPayoff(snapshot,'SPY',now);
  assert.equal(firstExpiry.mode,'modeled');
  assert.equal(firstExpiry.date,terminal.date);
  assert.ok(Number.isFinite(firstExpiry.pnlAt(110)));
});

test('marks Today at the latest underlying price using the selected option quote method',()=>{
  const snapshot=position();
  snapshot.quoteMethod='mid';
  snapshot.scenario={time:0};
  const spot=110;
  const baseline={spot,markPnl:chartOptionsPnl(snapshot,'SPY',bars,now).markPnl};
  const today=chartOptionsPayoff(snapshot,'SPY',now,baseline);
  assert.equal(today.pnlAt(spot),0);
  assert.ok(today.pnlAt(spot-5)<0);
  snapshot.legs[0].entry=3.5;
  baseline.markPnl=chartOptionsPnl(snapshot,'SPY',bars,now).markPnl;
  assert.equal(chartOptionsPayoff(snapshot,'SPY',now,baseline).pnlAt(spot),-100);
  snapshot.scenario.time=100;
  assert.equal(chartOptionsPayoff(snapshot,'SPY',now,baseline).pnlAt(spot),300);
});

test('anchors exact chart dates and interpolates a payoff between date slots',()=>{
  const times=['2026-12-18','2026-12-21'];
  assert.deepEqual(payoffDateBracket(times,Date.parse('2026-12-18')),
    {start:times[0],end:times[0],fraction:0});
  assert.deepEqual(payoffDateBracket(times,Date.parse('2026-12-19')),
    {start:times[0],end:times[1],fraction:1/3});
  assert.equal(payoffDateBracket(times,Date.parse('2026-12-22')),null);
  const intraday=Date.parse('2026-12-18T20:00:00Z')/1000;
  assert.deepEqual(payoffDateBracket([intraday,intraday+7200],(intraday+3600)*1000),
    {start:intraday,end:intraday+7200,fraction:.5});
});

test('supports a payoff width one tenth of the previous minimum and maps drag distance to size',()=>{
  for(const [paneWidth,oldMinimum] of [[300,43],[800,63],[1400,84]]){
    const minimum=payoffPlotWidth(paneWidth,MIN_PAYOFF_SIZE);
    assert.equal(minimum,oldMinimum/10);
    assert.equal(payoffSizeForWidth(paneWidth,minimum),MIN_PAYOFF_SIZE);
    const wider=minimum+35;
    assert.ok(Math.abs(payoffPlotWidth(paneWidth,payoffSizeForWidth(paneWidth,wider))-wider)<.001);
  }
});

test('shortens unbounded payoff tails and draws a continuation arrow in the payoff color',()=>{
  const snapshot=position();
  const arrows=payoff=>{
    const strokes=[];
    const context={
      save(){},restore(){},fillText(){},fillRect(){},fill(){},closePath(){},measureText(){return {width:12};},
      beginPath(){this.path=[];},moveTo(x,y){this.path.push([x,y]);},lineTo(x,y){this.path.push([x,y]);},
      stroke(){strokes.push({width:this.lineWidth,color:this.strokeStyle,path:this.path});}
    };
    const series={priceToCoordinate:price=>500-price,coordinateToPrice:y=>500-y};
    const layer=optionsPayoffPrimitive(series,()=>({payoff,spot:0,dateX:()=>50}),{});
    layer.paneViews()[0].renderer().draw({useMediaCoordinateSpace:draw=>
      draw({context,mediaSize:{width:800,height:437}})});
    return strokes;
  };
  assert.deepEqual(arrows(chartOptionsPayoff(snapshot,'SPY',now)).filter(stroke=>stroke.width===2),[]);
  for(const [side,direction,color] of [['buy',1,'#49d79d'],['sell',-1,'#f08b82']]){
    const leg={...snapshot.legs[0],side};
    const payoff=chartOptionsPayoff({...snapshot,legs:[leg]},'SPY',now);
    assert.equal(payoff.tailDirection,direction);
    assert.equal(payoff.cappedMagnitude,250);
    const strokes=arrows(payoff);
    const arrow=strokes.find(stroke=>stroke.width===2);
    const capped=strokes.find(stroke=>stroke.width===2.5&&stroke.color!==color);
    assert.equal(arrow.color,color);
    assert.equal(arrow.path.length,3);
    const cappedWidth=Math.max(...capped.path.map(point=>point[0]))-50;
    const arrowWidth=arrow.path[1][0]-50;
    assert.ok(Math.abs(arrowWidth-3*cappedWidth)<.01,'place the tip at three times the capped width');
    assert.ok(arrow.path[1][1]>380,'draw the tip near the payout range, below the chart top');
  }
});

test('mid, last and market marks use the correct prices and independent timestamps',()=>{
  const snapshot=position();
  snapshot.quoteMethod='mid';
  assert.equal(chartOptionsPnl(snapshot,'SPY',bars,now).markPnl,0);
  snapshot.quoteMethod='market';
  assert.equal(chartOptionsPnl(snapshot,'SPY',bars,now).markPnl,-100);
  snapshot.quoteMethod='last';
  assert.equal(chartOptionsPnl(snapshot,'SPY',bars,now).status,'missing-live-quotes');
  snapshot.legs[0].quote={last:2.9,tradeTime:now-10000};
  snapshot.legs[1].quote={last:1.2,tradeTime:now-15000};
  const last=chartOptionsPnl(snapshot,'SPY',bars,now);
  assert.equal(last.markPnl,70);
  assert.equal(last.quoteTime,now-15000);
  snapshot.legs[1].quote.tradeTime=now-3*86_400_000;
  assert.equal(chartOptionsPnl(snapshot,'SPY',bars,now).quoteTime,snapshot.legs[1].quote.tradeTime);
  snapshot.legs[1].quote.tradeTime=now+61_000;
  assert.equal(chartOptionsPnl(snapshot,'SPY',bars,now).status,'missing-live-quotes');
});

test('rejects a synthetic vertical credit above its width and keeps an entered fill',()=>{
  const snapshot=position();
  snapshot.quoteMethod='last';
  Object.assign(snapshot.legs[0],{side:'sell',entry:7.25,entryMethod:'last',
    quote:{...quote(6.4,6.6),last:7.25,tradeTime:now-86_400_000}});
  Object.assign(snapshot.legs[1],{side:'buy',entry:1.75,entryMethod:'last',
    quote:{...quote(2.2,2.4),last:1.75,tradeTime:now}});
  assert.match(chartOptionsPayoff(snapshot,'SPY',now).reason,/Last.*\$500\.00 spread/);
  assert.equal(chartOptionsPnl(snapshot,'SPY',bars,now).markPnl,null);

  snapshot.packagePremium=-400;
  assert.equal(chartOptionsPayoff(snapshot,'SPY',now).pnlAt(110),-100);
  assert.match(chartOptionsPnl(snapshot,'SPY',bars,now).reason,/Last.*\$500\.00 spread/);
  snapshot.quoteMethod='market';
  assert.ok(Math.abs(chartOptionsPnl(snapshot,'SPY',bars,now).markPnl+40)<1e-9);
});
