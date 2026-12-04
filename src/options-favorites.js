import {matchOrderedStrikes} from './options-strike-ruler.js';

const DAY = 86_400_000;
const number = value => value == null || value === '' ? NaN : Number(value);
const dateNumber = date => Date.parse(date+'T00:00:00Z');

export function favoriteTrade(legs,spot,today,quoteFor) {
  const start=dateNumber(today);
  const ratios=legs.map(leg=>number(leg.strike)/spot);
  if(!(spot>0)||!legs.length||ratios.some(value=>!Number.isFinite(value)||value<=0))return null;
  const template=legs.map((leg,i)=>{
    const days=Math.round((dateNumber(leg.expiry)-start)/DAY);
    const quantity=number(leg.quantity);
    const greeks=quoteFor(leg.quote)?.greeks;
    const delta=number(greeks?.delta);
    if(!Number.isInteger(days)||days<0||!Number.isInteger(quantity)||quantity<1||quantity>10000)return null;
    return {side:leg.side,type:leg.type,root:leg.root,quantity,days,ratio:ratios[i],
      delta:Number.isFinite(delta)&&Math.abs(delta)<=1?delta:null};
  });
  return template.every(Boolean)?template:null;
}

export function favoriteExpirations(template,dates,today) {
  const days=[...new Set(template.map(leg=>leg.days))].sort((a,b)=>a-b);
  const start=dateNumber(today);
  if(dates.length<days.length)return null;
  const selected=new Map();
  let first=0;
  days.forEach((offset,i)=>{
    const last=dates.length-days.length+i;
    const target=start+offset*DAY;
    let best=first;
    for(let j=first+1;j<=last;j++){
      if(Math.abs(dateNumber(dates[j])-target)<Math.abs(dateNumber(dates[best])-target))best=j;
    }
    selected.set(offset,dates[best]);
    first=best+1;
  });
  return selected;
}

// Legs saved at the same strike share a new strike. Distinct strikes preserve
// their ordering, including for calendars and diagonals spanning expirations.
export function matchFavoriteLegs(template,dates,chains,spot,quoteFor) {
  const contractsFor=i=>{
    const leg=template[i];
    const rows=chains.get(dates.get(leg.days))||[];
    const options=rows.filter(row=>row.type===leg.type&&row.symbol);
    const preferred=options.filter(row=>row.root===leg.root);
    return preferred.length?preferred:options;
  };
  const matchedDelta=(i,row)=>{
    const delta=number(quoteFor(row.quote)?.greeks?.delta);
    return template[i].delta!=null&&Number.isFinite(delta)&&Math.abs(delta)<=1?delta:null;
  };
  const rows=matchOrderedStrikes(template.map(leg=>leg.ratio),contractsFor,(i,row)=>{
    const {ratio,delta:target}=template[i],delta=matchedDelta(i,row);
    const distance=Math.abs(Number(row.strike)/spot-ratio);
    return delta!=null?Math.abs(delta-target)+distance*.001:target==null?distance:3+distance;
  });
  return rows?.map((row,i)=>({row,matched:matchedDelta(i,row)!=null}))??null;
}
