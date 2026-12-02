import assert from 'node:assert/strict';
import test from 'node:test';
import {estimateOptionsMedian,estimateOptionsMedianRelaxed,loadOptionsMedians,nearestMedianExpiry,estimateOptionsProbabilityLevels,loadOptionsProbability} from '../src/options-median.js';

const now=Date.parse('2026-01-15T20:00:00Z');
const expiry='2026-07-15';
function uniformChain({median=103,rate=.04,quoteAge=0,spread=.02}={}) {
  const time=new Date(now-quoteAge).toISOString();
  const years=(Date.parse(expiry+'T20:00:00Z')-now)/(365*86_400_000);
  const df=Math.exp(-rate*years);
  const low=median-20, high=median+20;
  return Array.from({length:20},(_,i)=>84+i*2).flatMap(strike=>['call','put'].map(type=>{
    const mid=df*(type==='call'?(high-strike)**2:(strike-low)**2)/80;
    return {root:'SPY',strike,type,quote:{bid:mid-spread/2,ask:mid+spread/2,time}};
  }));
}

test('uses the nearest listed expiry around each calendar horizon',()=>{
  const expirations=['2026-06-26','2026-07-17','2027-01-22'];
  assert.equal(nearestMedianExpiry(expirations,6,now),'2026-07-17');
  assert.equal(nearestMedianExpiry(expirations,12,now),'2027-01-22');
  assert.equal(nearestMedianExpiry(['2026-04-17'],6,now),undefined);
  assert.equal(nearestMedianExpiry(['2026-02-27','2026-02-28','2026-03-01'],6,
    Date.parse('2025-08-31T20:00:00Z')),'2026-02-28');
});

test('estimates the terminal median from discounted vertical quotes',()=>{
  for(const type of ['call','put']){
    const result=estimateOptionsMedian(uniformChain().filter(row=>row.type===type),{spot:100,expiry,now});
    assert.ok(result.spreadCount>=4);
    assert.ok(Math.abs(result.price-103)<.01);
    assert.equal(result.quoteTime,now);
  }
});

test('omits levels for stale, wide, sparse, or unbracketed quotes',()=>{
  const params={spot:100,expiry,now};
  assert.equal(estimateOptionsMedian(uniformChain({quoteAge:8*86_400_000}),params),null);
  assert.equal(estimateOptionsMedian(uniformChain({spread:10}),params),null);
  assert.equal(estimateOptionsMedian(uniformChain().slice(0,4),params),null);
  assert.equal(estimateOptionsMedian(uniformChain().filter(row=>row.strike<102),params),null);
});

test('lower-confidence mode still rejects stale, extreme or unbracketed chains',()=>{
  const params={spot:100,expiry,now};
  for(const chain of [uniformChain({quoteAge:8*86_400_000}),uniformChain({spread:10}),
    uniformChain().slice(0,4),uniformChain().filter(row=>row.strike<102)])
    assert.equal(estimateOptionsMedianRelaxed(chain,params),null);
});

test('expands the chain search to 80% when 30% cannot bracket the median',async()=>{
  const calls=[];
  const result=await loadOptionsMedians({symbol:'VXX',rate:.04,now,signal:new AbortController().signal,
    request:async (path,params)=>{
      if(path==='expirations')return {underlying:{value:100},expirations:[expiry]};
      calls.push(params.width);
      return {contracts:params.width===.30?uniformChain().filter(row=>row.strike<102):uniformChain()};
    }});
  assert.deepEqual(calls,[.30,.80]);
  assert.equal(result.levels[0].confidence,'standard');
  assert.equal(result.levels[0].range,.80);
  assert.ok(Math.abs(result.levels[0].price-103)<.01);
  assert.match(result.levels[1].error,/No listed expiration/);
});

test('reports why chains with no usable quotes are unavailable',async()=>{
  const result=await loadOptionsMedians({symbol:'VXX',rate:.04,now,signal:new AbortController().signal,
    request:async path=>path==='expirations'?{underlying:{value:100},expirations:[expiry]}:{contracts:uniformChain({quoteAge:8*86_400_000})}});
  assert.match(result.levels[0].error,/No fresh, valid two-sided quotes/);
  assert.equal(result.levels[0].price,undefined);
});

test('returns a labeled lower-confidence estimate for a defensible wider chain',()=>{
  const params={spot:100,expiry,now};
  const chain=uniformChain({spread:2});
  assert.equal(estimateOptionsMedian(chain,params),null);
  const result=estimateOptionsMedianRelaxed(chain,params);
  assert.equal(result.confidence,'lower');
  assert.ok(Math.abs(result.price-103)<1);
  assert.ok(result.sensitivity[0]<result.price && result.sensitivity[1]>result.price);
});

function mstrWideChain({expiry='2026-07-17',spread=2,now:quoteNow=now}={}){
  const years=(Date.parse(expiry+'T20:00:00Z')-quoteNow)/(365*86_400_000);
  const discount=Math.exp(-.04*years);
  return Array.from({length:25},(_,i)=>100+i*25).map(strike=>{
    const mid=discount*Math.max(0,700-strike)**2/1200;
    return {root:'MSTR',strike,type:'call',quote:{bid:Math.max(0,mid-spread/2),ask:mid+spread/2,time:new Date(quoteNow).toISOString()}};
  });
}

test('10/25/50/75/90 chances of finishing above a price use actual strikes and are ordered',()=>{
  const rows=estimateOptionsProbabilityLevels(uniformChain(),{spot:100,expiry,now});
  assert.deepEqual(rows.map(row=>row.probability),[10,25,50,75,90]);
  for(const [i,expected] of [119,113,103,93,87].entries()){
    assert.ok(Math.abs(rows[i].price-expected)<.1,JSON.stringify(rows[i]));
  }
});
test('leaves unbracketed tails unavailable without removing the interior forecast',()=>{
  const chain=uniformChain().filter(({strike})=>strike>=90&&strike<=116);
  const rows=estimateOptionsProbabilityLevels(chain,{spot:100,expiry,now});
  assert.deepEqual(rows.filter(row=>Number.isFinite(row.price)).map(row=>row.probability),[25,50,75]);
  assert.ok(rows.filter(row=>row.price==null).every(row=>row.error));
});
test('forecast uses listed expirations and preserves unavailable horizons',async()=>{
  const r=await loadOptionsProbability({symbol:'VXX',rate:.04,now,request:async path=>path==='expirations'?{underlying:{value:100},expirations:[expiry]}:{contracts:uniformChain()}});
  assert.equal(r.levels.length,15);
  assert.equal(r.levels.filter(x=>Number.isFinite(x.price)).length,5);
  assert.ok(r.levels.filter(x=>Number.isFinite(x.price)).every(x=>x.expiry===expiry));
});

test('a more liquid expiry can beat the nearest date and dates are assigned to just one horizon',async()=>{
  const nearest='2026-04-15', deeper='2026-04-24', middle='2026-05-25', distant='2027-03-12';
  const expirations=[nearest,deeper,middle,distant], calls=[];
  const result=await loadOptionsProbability({symbol:'SPY',rate:0,now,request:async(path,params)=>{
    if(path==='expirations')return {underlying:{value:100},expirations};
    calls.push(params.expiry);
    const chain=uniformChain({rate:0});
    return {contracts:params.expiry===deeper?chain.map(row=>({...row,openInterest:400,
      openInterestDate:'2026-01-14',quote:{...row.quote,bidSize:20,askSize:15}})):chain};
  }});
  assert.deepEqual(calls,expirations);
  assert.deepEqual([...new Set(result.levels.filter(row=>Number.isFinite(row.price)).map(row=>row.expiry))],[deeper,distant]);
  assert.ok(result.levels.filter(row=>row.label==='6M').every(row=>row.expiry==null));
});
test('preserves the first usable expiry if further liquidity checks hit a rate limit',async()=>{
  const nearest='2026-04-15', alternate='2026-04-24';
  const result=await loadOptionsProbability({symbol:'SPY',rate:0,now,request:async(path,params)=>{
    if(path==='expirations')return {underlying:{value:100},expirations:[nearest,alternate,expiry]};
    if(params.expiry===nearest)return {contracts:uniformChain({rate:0})};
    assert.equal(params.expiry,alternate);
    throw Object.assign(new Error('Quote limit reached'),{status:429,retryAfter:12});
  }});
  assert.equal(result.levels.length,5);
  assert.ok(result.levels.every(row=>row.expiry===nearest&&Number.isFinite(row.price)&&row.retryAfter===12));
});
test('MSTR-like high-volatility chain expands the strike window to recover all five quantiles',async()=>{
  const expirations=['2026-04-17','2026-07-17','2027-01-15'];
  const widths=[];
  const result=await loadOptionsProbability({symbol:'MSTR',rate:.04,now,request:async(path,params)=>{
    if(path==='expirations')return {underlying:{value:400},expirations};
    widths.push([params.expiry,params.width]);
    const all=mstrWideChain({expiry:params.expiry,now});
    return {contracts:all.filter(x=>x.strike>=400*(1-params.width)&&x.strike<=400*(1+params.width))};
  }});
  assert.equal(result.levels.length,15);
  assert.equal(result.levels.filter(x=>Number.isFinite(x.price)).length,15);
  assert.ok(widths.some(x=>x[1]===.8));
  for(const expiry of expirations){
    const rows=result.levels.filter(x=>x.expiry===expiry).sort((a,b)=>b.probability-a.probability);
    assert.ok(rows.every((row,i)=>i===0||row.price>rows[i-1].price),JSON.stringify(rows));
    assert.ok(Math.abs(rows.find(row=>row.probability===50).price-400)<5);
  }
});
test('lower-confidence MSTR-style quotes retain usable zero-bid wings and disclose uncertainty',()=>{
  const chain=mstrWideChain({spread:15});
  assert.ok(chain.some(x=>x.quote.bid===0&&x.quote.ask>0));
  const rows=estimateOptionsProbabilityLevels(chain,{spot:400,expiry,now});
  assert.ok(rows.some(x=>x.confidence==='lower'&&Number.isFinite(x.price)));
});
