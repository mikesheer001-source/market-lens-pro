import {OPTIONS_QUOTE_MAX_AGE_MS} from './options-api.js';

export const OPTION_QUOTE_METHODS={mid:'Mid',last:'Last',market:'Market'};

const numeric=value=>value==null||value===''?NaN:Number(value);
const timestamp=value=>typeof value==='number'?value:Date.parse(value);

export function optionQuotePrice(quote,method,side,{closing=false,now=Date.now(),maxAgeMs=OPTIONS_QUOTE_MAX_AGE_MS}={}){
  const time=timestamp(method==='last'?quote?.tradeTime:quote?.time);
  if(!Number.isFinite(time)||time>now+60_000||now-time>maxAgeMs)return null;
  if(method==='last'){
    const price=numeric(quote?.last);
    return Number.isFinite(price)&&price>0?{price,time}:null;
  }
  const bid=numeric(quote?.bid),ask=numeric(quote?.ask);
  if(!Number.isFinite(bid)||bid<0||!Number.isFinite(ask)||ask<=0||bid>ask)return null;
  return {price:method==='market'?((side==='buy')!==closing?ask:bid):(bid+ask)/2,time};
}

// Quote and trade timestamps are independent. Keep whichever part is fresh.
export function recentOptionSnapshot(quote,now=Date.now()){
  if(!quote)return null;
  const book=optionQuotePrice(quote,'mid','buy',{now}),trade=optionQuotePrice(quote,'last','buy',{now});
  if(!book&&!trade)return null;
  const oldBook=!book&&(quote.bid!=null||quote.ask!=null||quote.time!=null);
  const oldTrade=!trade&&(quote.last!=null||quote.tradeTime!=null);
  if(!oldBook&&!oldTrade)return quote;
  return {...quote,
    ...(oldBook?{bid:null,ask:null,time:null,iv:null,greeks:null}:{}),
    ...(oldTrade?{last:null,tradeTime:null}:{})};
}

// A recent last trade can seed a hypothetical entry when Mid is unavailable.
// The selected closing mark remains independent of the entry estimate.
export function automaticOptionEntry(quote,method,side){
  const price=optionQuotePrice(quote,method,side);
  if(price)return {...price,method};
  const last=method==='mid'&&optionQuotePrice(quote,'last',side);
  return last?{...last,method:'last'}:null;
}

export const AWAITING_OPTION_ENTRY='Waiting for a recent options quote. The entry premium fills automatically.';
