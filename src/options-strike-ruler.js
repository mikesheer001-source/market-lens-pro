export function strikeDomain(spot, strikes, chain) {
  const center = spot > 0 && spot <= 1e6 ? spot :
    strikes.length ? strikes.reduce((total,strike) => total+strike,0)/strikes.length : null;
  if (!center) return null;
  const padding = center * (chain.length ? 0.06 : 0.15);
  const values = [...strikes, ...chain.map(row => row.strike)];
  const low = Math.max(0.01, Math.min(center - padding, ...values));
  const high = Math.max(center + padding, ...values);
  return {low, high};
}

export function strikeTargets(leg, contracts, {low, high}) {
  if (leg.symbol) {
    return contracts.filter(row => row.root === leg.root && row.type === leg.type && row.expiry === leg.expiry)
      .sort((a,b) => a.strike - b.strike);
  }
  const approximate = (high - low) / 60;
  const magnitude = 10 ** Math.floor(Math.log10(approximate));
  const step = Math.max(0.01, magnitude * ([1,2,5,10].find(n => n * magnitude >= approximate) ?? 10));
  const first = Math.ceil(low / step);
  const last = Math.floor(high / step);
  return Array.from({length:Math.max(0,last-first+1)}, (_,i) => ({
    strike:Number(((first+i)*step).toFixed(2))
  }));
}

export function nearestStrike(targets, price) {
  return targets.reduce((best, row) => !best || Math.abs(row.strike-price) < Math.abs(best.strike-price) ? row : best, null);
}

// Find the lowest-cost listed setup while keeping equal strikes together and
// preserving the order of distinct strikes.
export function matchOrderedStrikes(targets,contractsFor,costOf){
  const groups=new Map();
  targets.forEach((strike,i)=>{
    if(!groups.has(strike))groups.set(strike,[]);
    groups.get(strike).push(i);
  });
  let previous=[];
  for(const [,indices] of [...groups].sort(([a],[b])=>a-b)){
    const choices=indices.map(i=>new Map(contractsFor(i).map(row=>[Number(row.strike),row])));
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
      const cost=rows.reduce((sum,row,i)=>sum+costOf(indices[i],row),best?.cost??0);
      current.push({strike,cost,indices,rows,parent:best});
    }
    if(!current.length)return null;
    previous=current;
  }
  const matches=[];
  let result=previous.reduce((best,item)=>!best||item.cost<best.cost?item:best,null);
  while(result){
    result.indices.forEach((index,i)=>{matches[index]=result.rows[i];});
    result=result.parent;
  }
  return matches;
}

// A group move is atomic: every listed leg must have the same strike delta
// available in its own expiry/type/root. Never independently round spread legs.
export function groupStrikeTargets(legs, contractsFor, domain, anchor) {
  if (!legs.length || !Number.isFinite(anchor) || legs.some(leg=>!(Number(leg.strike)>0))) return [];
  const cents = n=>Math.round(n*100);
  const listed = legs.findIndex(leg=>leg.symbol);
  const reference = listed>=0?listed:0;
  const choices = strikeTargets(legs[reference],contractsFor(legs[reference]),domain);
  const shifts = [...new Set([0,...choices.map(row=>cents(row.strike)-cents(legs[reference].strike))])];
  const targets=[];
  for(const delta of shifts){
    const strike= (cents(anchor)+delta)/100;
    if(strike<domain.low || strike>domain.high)continue;
    const rows=legs.map(leg=>{
      const value=(cents(leg.strike)+delta)/100;
      if(value<0.01||value>1e6)return null;
      if(!delta)return {strike:Number(leg.strike)};
      return leg.symbol?contractsFor(leg).find(row=>row.root===leg.root&&row.type===leg.type&&row.expiry===leg.expiry&&cents(row.strike)===cents(value))||null:{strike:value};
    });
    if(rows.every(Boolean))targets.push({strike,delta:delta/100,rows});
  }
  return targets.sort((a,b)=>a.strike-b.strike);
}

// Anchor marks to the strike price grid. Change the interval only when the
// current one would put labels too close together.
export function strikeRulerTicks({low,high},pixels,minimumLabelSpacing) {
  const raw=(high-low)*minimumLabelSpacing/Math.max(pixels,minimumLabelSpacing);
  if(!(raw>0))return [];
  const unit=10**Math.floor(Math.log10(raw));
  const step=Math.max(.01,unit*([1,2,5,10].find(value=>value*unit>=raw)??10));
  const from=Math.ceil((low-1e-8)/step),to=Math.floor((high+1e-8)/step);
  return Array.from({length:Math.max(0,to-from+1)},(_,i)=>Number(((i+from)*step).toFixed(2)));
}

export function strikeRangeRequest({low,high}){
  low=Math.max(.01,low);
  high=Math.min(1e6,Math.max(low+.01,high));
  const center=(low+high)/2;
  const width=Math.min(1,Math.max(.01,(high-low)/(2*center)));
  return {center,width,coverage:{low:center*(1-width),high:center*(1+width)}};
}

export function coversStrikeRange(intervals,{low,high}){
  let edge=low;
  for(const interval of [...intervals].sort((a,b)=>a.low-b.low)){
    if(interval.high<edge-1e-6)continue;
    if(interval.low>edge+1e-6)return false;
    edge=interval.high;
    if(edge>=high-1e-6)return true;
  }
  return false;
}
