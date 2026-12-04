export const OPTION_QUOTE_METHODS={mid:'Mid',last:'Last',market:'Market'};

const numeric=value=>value==null||value===''?NaN:Number(value);
const timestamp=value=>typeof value==='number'?value:Date.parse(value);

export function optionQuotePrice(quote,method,side,{closing=false,now=Date.now()}={}){
  const time=timestamp(method==='last'?quote?.tradeTime:quote?.time);
  if(!Number.isFinite(time)||time>now+60_000)return null;
  if(method==='last'){
    const price=numeric(quote?.last);
    return Number.isFinite(price)&&price>0?{price,time}:null;
  }
  const bid=numeric(quote?.bid),ask=numeric(quote?.ask);
  if(!Number.isFinite(bid)||bid<0||!Number.isFinite(ask)||ask<=0||bid>ask)return null;
  return {price:method==='market'?((side==='buy')!==closing?ask:bid):(bid+ask)/2,time};
}

// Quote and trade timestamps are independent. Keep whichever part is valid.
export function usableOptionSnapshot(quote,now=Date.now()){
  if(!quote)return null;
  const book=optionQuotePrice(quote,'mid','buy',{now}),trade=optionQuotePrice(quote,'last','buy',{now});
  if(!book&&!trade)return null;
  const invalidBook=!book&&(quote.bid!=null||quote.ask!=null||quote.time!=null);
  const invalidTrade=!trade&&(quote.last!=null||quote.tradeTime!=null);
  if(!invalidBook&&!invalidTrade)return quote;
  return {...quote,
    ...(invalidBook?{bid:null,ask:null,time:null,iv:null,greeks:null}:{}),
    ...(invalidTrade?{last:null,tradeTime:null}:{})};
}

// The latest trade can seed a hypothetical entry when Mid is unavailable.
// The selected closing mark remains independent of the entry estimate.
export function automaticOptionEntry(quote,method,side){
  const price=optionQuotePrice(quote,method,side);
  if(price)return {...price,method};
  const last=method==='mid'&&optionQuotePrice(quote,'last',side);
  return last?{...last,method:'last'}:null;
}

export const AWAITING_OPTION_ENTRY='Waiting for an options price. The entry premium fills automatically.';
