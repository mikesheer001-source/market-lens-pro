import {OPTION_QUOTE_METHODS,optionQuotePrice,AWAITING_OPTION_ENTRY} from './options-quote-pricing.js';
import {expirationTime,expiryPnl,expiryStats,initialDebit,optionsScenarioDate,scenarioPnl} from './options-payoff.js';
import {verticalEntryQuoteIssue,verticalQuoteIssue} from './options-vertical.js';

const numeric=value=>value===''||value==null?null:Number(value);
const units=leg=>(leg.side==='buy'?1:-1)*leg.quantity*leg.multiplier;
const unavailable=(status,reason,extra={})=>({
  available:false,status,reason,points:[],breakevens:[],markPnl:null,...extra
});

function positionInputs(snapshot,symbol){
  if(!snapshot||snapshot.symbol!==symbol)
    return unavailable('symbol-mismatch','Options Builder is set to '+(snapshot?.symbol||'another symbol')+
      ', not '+symbol+'.');
  if(!Array.isArray(snapshot.legs)||!snapshot.legs.length)
    return unavailable('no-position','Add an Options Builder position for '+symbol+'.');

  const fee=numeric(snapshot.fee)??0,packagePremium=numeric(snapshot.packagePremium);
  if(!Number.isFinite(fee)||fee<0||fee>10000)
    return unavailable('invalid-fee','Enter a valid Options Builder fee per contract.');

  const legs=snapshot.legs.map(leg=>({...leg,strike:numeric(leg.strike),quantity:numeric(leg.quantity),
    multiplier:numeric(leg.multiplier)??100,entry:numeric(leg.entry),expiresAt:expirationTime(leg)}));
  if(legs.some(leg=>!(leg.strike>0&&leg.strike<=1e6)||!Number.isInteger(leg.quantity)||leg.quantity<1||leg.quantity>10000||
    !(Number.isFinite(leg.multiplier)&&leg.multiplier>0)||!['buy','sell'].includes(leg.side)||!['call','put'].includes(leg.type)||
    !Number.isFinite(leg.expiresAt)))
    return unavailable('invalid-position','Every option leg needs a valid side, type, strike, quantity and expiration.');
  return {legs,fee,packagePremium};
}

function positionDebit({legs,fee,packagePremium}){
  if(packagePremium==null){
    const missing=legs.filter(leg=>leg.entry==null||leg.entry<0||leg.entry>1e6);
    if(missing.length)return missing.every(leg=>leg.awaitingEntry)?
      unavailable('awaiting-quote',AWAITING_OPTION_ENTRY):
      unavailable('missing-premium','Enter each manual leg premium or a net package premium in Options Builder.');
    const issue=verticalEntryQuoteIssue(legs,initialDebit(legs));
    if(issue)return unavailable('invalid-quote-entry',issue);
  }
  const fees=legs.reduce((sum,leg)=>sum+fee*leg.quantity,0);
  const debit=packagePremium==null?initialDebit(legs,fee):packagePremium+fees;
  return Number.isFinite(debit)?debit:unavailable('invalid-premium','The selected position has an invalid entry premium.');
}

function expirationBreakevens(legs,debit){
  const {roots,flat}=expiryStats(legs,debit);
  return [...roots,...flat.flatMap(([low,high])=>Number.isFinite(high)?[low,high]:[low])]
    .filter(value=>Number.isFinite(value)&&value>=0).sort((a,b)=>a-b)
    .filter((value,index,array)=>!index||Math.abs(value-array[index-1])>1e-7);
}

/** Price-conditional payoff, calculated from the position's set entry terms. */
export function chartOptionsPayoff(snapshot,symbol,now=Date.now(),{spot,markPnl}={}){
  const inputs=positionInputs(snapshot,symbol);
  if(!inputs.legs)return inputs;
  const {legs}=inputs;
  const debit=positionDebit(inputs);
  if(typeof debit!=='number')return debit;
  const {expiry,single,start,at,validModel,model}=optionsScenarioDate(legs,snapshot.scenario,now);
  if(expiry<=now)return unavailable('expired','The selected option expiration has passed.');
  if(!single&&!validModel)return unavailable('invalid-model','Enter valid pricing assumptions to chart mixed expirations.');
  const exact=single&&(at===expiry||!validModel);
  const date=exact?expiry:at;
  const today=date===start;
  // Apply modeled P&L changes to today's market mark. Fade out the
  // adjustment by first expiry and keep the IV slider relative to quoted IV.
  const quoteAnchored=date<expiry&&spot>0&&Number.isFinite(spot)&&Number.isFinite(markPnl);
  const adjustment=quoteAnchored?
    (markPnl-scenarioPnl(legs,spot,start,debit,{...model,shift:0}))*((expiry-date)/(expiry-start)):0;
  const pnlAt=price=>exact?expiryPnl(legs,price,debit):scenarioPnl(legs,price,date,debit,model)+adjustment;
  const breakevens=exact?expirationBreakevens(legs,debit):[];
  const knots=[...legs.map(leg=>leg.strike),...breakevens];
  const tailDirection=Math.sign(legs.reduce((total,leg)=>total+(leg.type==='call'?units(leg):0),0));
  let cappedMagnitude=0;
  if(tailDirection){
    if(exact){
      const {low,high}=expiryStats(legs,debit);
      cappedMagnitude=Math.max(0,tailDirection>0?-low:high);
    }else{
      // The model can turn between strikes, so also sample prices between and above the strikes.
      const upper=Math.max(...knots)*2;
      const prices=[...knots,...Array.from({length:65},(_,i)=>i*upper/64)];
      cappedMagnitude=Math.max(0,...prices.map(price=>-tailDirection*pnlAt(price)));
    }
  }
  const usesLastEntry=inputs.packagePremium==null&&snapshot.quoteMethod==='mid'&&
    legs.some(leg=>leg.entryMethod==='last'&&leg.awaitingEntry);
  return {available:true,tailDirection,cappedMagnitude,mode:exact?'expiry':'modeled',date,expiry,today,quoteAnchored,
    pnlAt,breakevens,knots,usesLastEntry};
}

/** Quote-verified expiration payoff and P&L based on the latest available option prices. */
export function chartOptionsPnl(snapshot,symbol,bars,now=Date.now()){
  const inputs=positionInputs(snapshot,symbol);
  if(!inputs.legs)return inputs;
  const {legs}=inputs;
  const method=Object.hasOwn(OPTION_QUOTE_METHODS,snapshot.quoteMethod)?snapshot.quoteMethod:'market';
  const marks=[];
  for(const leg of legs){
    const mark=leg.symbol&&optionQuotePrice(leg.quote,method,leg.side,{closing:true,now});
    if(!mark)return unavailable('missing-live-quotes',method==='last'?'Last trade prices are required for every option leg.':
      'Bid/ask quotes are required for every option leg.');
    marks.push(mark);
  }
  const debit=positionDebit(inputs);
  if(typeof debit!=='number')return debit;

  const liquidation=legs.reduce((sum,leg,i)=>sum+units(leg)*marks[i].price,0);
  const issue=verticalQuoteIssue(legs,liquidation,method);
  if(issue)return unavailable('invalid-quote-mark',issue);
  const markPnl=liquidation-debit;
  const quoteTime=Math.min(...marks.map(mark=>mark.time));
  const expirations=legs.map(leg=>leg.expiresAt);
  const expiry=Math.min(...expirations);
  const mark={markPnl,quoteTime,feed:snapshot.feed||'unknown',method,debit,legs:legs.length};

  if(!expirations.every(value=>value===expiry))
    return unavailable('mixed-expirations',
      'Quote-based P&L is available. The expiry overlay requires a single settlement time.',
      {...mark});
  if(expiry<=now)
    return unavailable('expired','The selected option expiration has passed.',{...mark});
  if(!Array.isArray(bars)||!bars.length)
    return unavailable('no-chart-bars','No genuine chart bars are available for the selected symbol.',{...mark});

  const points=bars.filter(bar=>bar?.time!=null&&Number.isFinite(Number(bar.close??bar.value)))
    .map(bar=>({time:bar.time,price:Number(bar.close??bar.value),
      pnl:expiryPnl(legs,Number(bar.close??bar.value),debit)}));
  if(!points.length)
    return unavailable('no-chart-bars','No genuine chart closes are available for the selected symbol.',{...mark});

  const breakevens=expirationBreakevens(legs,debit);
  return {available:true,status:'ready',reason:'',...mark,expiry,breakevens,points};
}
