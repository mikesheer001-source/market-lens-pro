import assert from 'node:assert/strict';
import {test} from 'node:test';
import {favoriteTrade,favoriteExpirations,matchFavoriteLegs} from '../src/options-favorites.js';

const call=(strike,expiry,delta)=>({strike,expiry,type:'call',root:'SPY',symbol:expiry+strike,
  side:'buy',quantity:1,quote:delta==null?null:{greeks:{delta}}});
const latest=quote=>quote;
const today='2026-12-04',front='2026-12-18',back='2027-01-15';
const dates=['2026-12-24','2026-12-31','2027-01-29'];

test('stars delta and days to expiration without copying the old premiums',()=>{
  const saved=favoriteTrade([{...call(100,front,.57),entry:5.5},{...call(100,back,.63),side:'sell',quantity:2}],100,today,latest);
  assert.deepEqual(saved.map(({delta,days,ratio,quantity})=>({delta,days,ratio,quantity})),[
    {delta:.57,days:14,ratio:1,quantity:1},{delta:.63,days:42,ratio:1,quantity:2}]);
  assert.ok(saved.every(leg=>!Object.hasOwn(leg,'entry')));
});

test('keeps calendar dates distinct and matches a common strike by combined delta distance',()=>{
  const saved=favoriteTrade([call(100,front,.56),call(100,back,.7)],100,today,latest);
  const expiries=favoriteExpirations(saved,dates,today);
  assert.deepEqual([...expiries.values()],[dates[0],dates[2]]);
  assert.equal(favoriteExpirations(saved,[dates[0]],today),null);
  const chains=new Map([
    [dates[0],[call(104,dates[0],.56),call(107,dates[0],.54),call(110,dates[0],.47)]],
    [dates[2],[call(107,dates[2],.69),call(110,dates[2],.7)]]
  ]);
  const result=matchFavoriteLegs(saved,expiries,chains,105,latest);
  assert.deepEqual(result.map(({row,matched})=>[row.strike,matched]),[[107,true],[107,true]]);
});

test('preserves vertical strike order and falls back to moneyness when a delta is unavailable',()=>{
  const saved=favoriteTrade([call(95,front,.7),call(100,front,null)],100,today,latest);
  const expiries=favoriteExpirations(saved,[front],today);
  const chain=[call(190,front,.75),call(200,front,.7),call(210,front,.6)];
  const result=matchFavoriteLegs(saved,expiries,new Map([[front,chain]]),200,latest);
  assert.deepEqual(result.map(({row,matched})=>[row.strike,matched]),[[190,true],[200,false]]);
});
