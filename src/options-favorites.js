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
  const groups=new Map();
  template.forEach((leg,i)=>{
    if(!groups.has(leg.ratio))groups.set(leg.ratio,[]);
    groups.get(leg.ratio).push({leg,i});
  });
  let previous=[];
  for(const [ratio,legs] of [...groups].sort(([a],[b])=>a-b)){
    const choices=legs.map(({leg})=>{
      const rows=chains.get(dates.get(leg.days))||[];
      const options=rows.filter(row=>row.type===leg.type&&row.symbol);
      const preferred=options.filter(row=>row.root===leg.root);
      return new Map((preferred.length?preferred:options).map(row=>[Number(row.strike),row]));
    });
    const current=[];
    let cursor=0,best=null;
    for(const strike of [...choices[0].keys()].sort((a,b)=>a-b)){
      const rows=choices.map(map=>map.get(strike));
      if(!rows.every(Boolean))continue;
      while(cursor<previous.length&&previous[cursor].strike<strike){
        const candidate=previous[cursor++];
        if(!best||candidate.cost<best.cost)best=candidate;
      }
      if(previous.length&&!best)continue;
      const distance=Math.abs(strike/spot-ratio);
      let cost=best?.cost??0;
      const picked=rows.map((row,i)=>{
        const target=legs[i].leg.delta,delta=number(quoteFor(row.quote)?.greeks?.delta);
        const matched=target!=null&&Number.isFinite(delta)&&Math.abs(delta)<=1;
        cost+=matched?Math.abs(delta-target)+distance*.001:target==null?distance:3+distance;
        return {row,i:legs[i].i,matched};
      });
      current.push({strike,cost,picked,parent:best});
    }
    if(!current.length)return null;
    previous=current;
  }
  let result=previous.reduce((best,item)=>!best||item.cost<best.cost?item:best,null);
  const matches=[];
  while(result){
    for(const {i,row,matched} of result.picked)matches[i]={row,matched};
    result=result.parent;
  }
  return matches;
}
