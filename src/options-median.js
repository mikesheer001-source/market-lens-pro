const dayMs = 86_400_000;
export const medianHorizons = [{months:6,label:'6M',color:'#7bdac6'}, {months:12,label:'1Y',color:'#f0bd77'}];

function horizonDate(months, now) {
  const target = new Date(now);
  const day = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth()+months);
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
  target.setUTCDate(Math.min(day,lastDay));
  return target.getTime();
}
const expiryTime = date => Date.parse(date+'T20:00:00Z');
function nearbyExpirations(expirations, target, now, maxDays=45) {
  return expirations.map(expiry => ({expiry,time:expiryTime(expiry)}))
    .filter(({time}) => time>now && Math.abs(time-target)<=maxDays*dayMs)
    .sort((a,b)=>Math.abs(a.time-target)-Math.abs(b.time-target));
}
export function nearestMedianExpiry(expirations,months,now=Date.now()) {
  return nearbyExpirations(expirations,horizonDate(months,now),now)[0]?.expiry;
}

function eligibleQuotes(contracts, now, maxSpread, allowZeroBid=false) {
  const quotes = contracts.filter(({strike,type,quote}) => {
    const age = now-Date.parse(quote?.time);
    return Number.isFinite(strike) && strike>0 && ['call','put'].includes(type) &&
      Number.isFinite(age) && age >= -60_000 && age <= 7*dayMs && Number.isFinite(quote.bid) &&
      Number.isFinite(quote.ask) && (allowZeroBid?quote.bid>=0:quote.bid>0) && quote.ask>0 && quote.ask>=quote.bid && quote.ask-quote.bid <= maxSpread*(quote.ask+quote.bid)/2;
  });
  const latest = Math.max(...quotes.map(({quote})=>Date.parse(quote.time)));
  return quotes.filter(({quote}) => latest-Date.parse(quote.time)<=dayMs);
}

// European vertical slopes approximate discounted digital prices. Pool reversals
// so a noisy chain still yields a monotone estimate of the terminal CDF.
function monotone(samples) {
  const blocks=[];
  for (const sample of samples) {
    blocks.push({points:[sample],weight:sample.weight,sum:sample.probability*sample.weight});
    while (blocks.length>1) {
      const upper=blocks.at(-1), lower=blocks.at(-2);
      if (lower.sum/lower.weight <= upper.sum/upper.weight) break;
      blocks.pop();
      lower.points.push(...upper.points);
      lower.weight+=upper.weight;
      lower.sum+=upper.sum;
    }
  }
  return blocks.flatMap(block=>block.points.map(point=>({...point,probability:block.sum/block.weight})));
}

// First retain the original strict filters; then widen verticals and allow
// less liquid quotes only if their bid/ask sensitivity still bounds a crossing.
const strict={confidence:'standard',maxSpread:.30,maxUncertainty:.20,widths:[.018,.035,.05,.065,.08],maxGap:.12};
const relaxed={confidence:'lower',maxSpread:2,maxUncertainty:.40,widths:[.035,.05,.065,.08,.10,.12,.16,.20,.25,.30,.35],maxGap:.35};

function evaluateMedian(contracts, {spot,expiry,rate=.04,now=Date.now(),target=.5}, policy) {
  const years=(Date.parse(expiry+'T20:00:00Z')-now)/(365*dayMs);
  if (!(spot>0 && years>0 && Number.isFinite(rate))) return {error:'Invalid underlying price, expiry or rate'};
  if (!contracts.length) return {error:'No contracts returned for this strike range'};
  const valid=eligibleQuotes(contracts,now,Infinity,true);
  if (!valid.length) return {error:'No fresh, valid two-sided quotes with a positive bid (maximum age 7 days)'};
  const eligible=eligibleQuotes(contracts,now,policy.maxSpread,policy.confidence==='lower');
  if (!eligible.length) return {error:'No quotes pass the spread and timestamp filters'};
  const byRoot=new Map();
  for (const row of eligible) {
    if (!byRoot.has(row.root)) byRoot.set(row.root,[]);
    byRoot.get(row.root).push(row);
  }
  const discount=Math.exp(-rate*years);
  let maxSamples=0;
  for (const rows of [...byRoot.values()].sort((a,b)=>b.length-a.length)) {
    const strikes=[...new Set(rows.map(row=>row.strike))].sort((a,b)=>a-b);
    const byStrike=new Map(rows.map(row=>[row.type+':'+row.strike,row.quote]));
    for (const width of policy.widths) {
      const result=estimateAtWidth(strikes,byStrike,discount,spot,width,policy,target);
      maxSamples=Math.max(maxSamples,result.sampleCount);
      if (result.price!=null) return {...result,expiry,confidence:policy.confidence};
    }
  }
  return {error:maxSamples<4
    ? 'Only '+maxSamples+' usable vertical spreads; at least 4 required ('+eligible.length+' eligible quotes of '+contracts.length+' contracts)'
    : policy.confidence==='lower'
      ? 'Quotes do not bound a reliable 50% crossing within the allowed strike and bid/ask sensitivity limits'
      : 'Usable quotes do not bracket a reliable 50% crossing'};
}

export function estimateOptionsMedian(contracts, params) {
  const result=evaluateMedian(contracts,params,strict);
  return result.price!=null ? result : null;
}

export function estimateOptionsMedianRelaxed(contracts, params) {
  const result=evaluateMedian(contracts,params,relaxed);
  return result.price!=null ? result : null;
}

function estimateAtWidth(strikes,byStrike,discount,spot,width,policy,target=.5) {
  const samples=[];
  const mid=q=>(q.bid+q.ask)/2;
  let right=1;
  for (const low of strikes) {
    while (right<strikes.length && strikes[right]-low<spot*width) right++;
    const high=strikes[right];
    if (high===undefined) break;
    if (high-low>spot*(width+.025)) continue;
    const distance=(high-low)*discount;
    const estimates=[];
    for (const type of ['call','put']) {
      const a=byStrike.get(type+':'+low), b=byStrike.get(type+':'+high);
      if (!a || !b) continue;
      const uncertainty=(a.ask-a.bid+b.ask-b.bid)/(2*distance);
      if (uncertainty>policy.maxUncertainty) continue;
      const change=(mid(b)-mid(a))/distance;
      const probability=(type==='call'?1:0)+change;
      if (probability<-.05 || probability>1.05) continue;
      estimates.push({probability:Math.max(0,Math.min(1,probability)),weight:1/Math.max(.025,uncertainty)**2,uncertainty,
        time:Math.min(Date.parse(a.time),Date.parse(b.time))});
    }
    if (!estimates.length) continue;
    const weight=estimates.reduce((total,x)=>total+x.weight,0);
    samples.push({strike:(low+high)/2,weight,time:Math.min(...estimates.map(x=>x.time)),
      uncertainty:Math.max(...estimates.map(x=>x.uncertainty)),
      probability:estimates.reduce((total,x)=>total+x.probability*x.weight,0)/weight});
  }
  if (samples.length<4) return {sampleCount:samples.length};
  const fitted=monotone(samples);
  const below=fitted.findLast(point=>point.probability<target), above=fitted.find(point=>point.probability>target);
  if (!below || !above || above.strike-below.strike>spot*policy.maxGap || above.probability-below.probability<.015) return {sampleCount:samples.length};
  const ties=fitted.filter(point=>Math.abs(point.probability-target)<1e-10);
  const price=ties.length ? (ties[0].strike+ties.at(-1).strike)/2 :
    below.strike+(target-below.probability)*(above.strike-below.strike)/(above.probability-below.probability);
  const quoteTime=Math.min(below.time,above.time,...ties.map(point=>point.time));
  let sensitivity,sensitivityBounded=policy.confidence!=='lower';
  if (policy.confidence==='lower') {
    // Prefer a range whose individual bid/ask intervals clear the target.
    const lo=samples.findLast(p=>p.strike<price && p.probability+p.uncertainty<target);
    const hi=samples.find(p=>p.strike>price && p.probability-p.uncertainty>target);
    if (lo && hi && hi.strike-lo.strike<=spot*.35) {
      sensitivity=[lo.strike,hi.strike];
      sensitivityBounded=true;
    } else {
      // Do not hide a midpoint estimate solely because noisy quote intervals
      // overlap the target; show the adjacent midpoint bracket and mark it.
      sensitivity=[below.strike,above.strike];
    }
  }
  return {price,quoteTime,spreadCount:samples.length,sampleCount:samples.length,width,sensitivity,sensitivityBounded};
}

export async function loadOptionsMedians({request,symbol,rate,signal,now=Date.now()}) {
  const listing=await request('expirations',{symbol},signal);
  const spot=listing.underlying?.value;
  if (!(spot>0)) return {levels:[],message:'No Alpaca underlying quote is available.'};
  const results=await Promise.all(medianHorizons.map(async horizon=>{
    const candidates=nearbyExpirations(listing.expirations??[],horizonDate(horizon.months,now),now).slice(0,3).map(({expiry})=>expiry);
    if (!candidates.length) return {...horizon,error:'No listed expiration within 45 days of this horizon'};
    const failures=[];
    let lower=null;
    for (const expiry of candidates) {
      let narrow=null;
      const params={spot,expiry,rate,now};
      for (const range of [.30,.80,.95]) {
        try {
          const data=await request('chain',{symbol,expiry,center:spot,width:range},signal);
          const contracts=data.contracts??[];
          const standard=evaluateMedian(contracts,params,strict);
          if (standard.price!=null) return {...horizon,...standard,range};
          const fallback=evaluateMedian(contracts,params,relaxed);
          if (fallback.price!=null) {
            const candidate={...horizon,...fallback,range};
            if (range===.30) narrow=candidate;
            else if (!lower) lower=candidate;
          } else failures.push(expiry+' ±'+Math.round(range*100)+'%: '+fallback.error);
        } catch(error) {
          if (signal?.aborted) throw error;
          if ([401,403,429].includes(error.status))
            return {...(lower??narrow??horizon),...(!(lower??narrow)?{expiry,error:error.message}:{}),retryAfter:error.status===429?error.retryAfter:undefined};
          failures.push(expiry+' ±'+Math.round(range*100)+'%: '+error.message);
        }
      }
      if (!lower && narrow) lower=narrow;
      // A defensible estimate near the requested horizon is preferable to
      // unnecessary API requests for more distant expirations.
      if (lower) return lower;
    }
    return {...horizon,expiry:candidates[0],error:failures.join(' | ')||'Nearby expirations lack a reliable 50/50 level'};
  }));
  return {levels:results,spot};
}

export const probabilityHorizons=[{months:3,label:'3M'},{months:6,label:'6M'},{months:12,label:'1Y'}];
export const probabilityBands=[
  {probability:10,color:'#ef7f96'}, {probability:25,color:'#e5a34b'}, {probability:50,color:'#4295ff'},
  {probability:75,color:'#22b88a'}, {probability:90,color:'#c4a1f5'}
];
const isTail = ({probability}) => probability===10 || probability===90;
const isOutOfOrder = rows => rows.some((row,i)=>i>0 && row.price>rows[i-1].price);
const unordered = row => ({...row,price:undefined,error:'Inconsistent quantile ordering; no reliable estimate'});

// All quantiles for a horizon use the same listed expiry and chain.
// A survival probability of p corresponds to a terminal CDF of 1-p.
export function estimateOptionsProbabilityLevels(contracts,params){
  const levels=probabilityBands.map(band=>{
    const p={...params,target:1-band.probability/100};
    const standard=evaluateMedian(contracts,p,strict);
    const estimate=standard.price!=null?standard:evaluateMedian(contracts,p,relaxed);
    return {...band,...estimate,...(estimate.price==null?{error:estimate.error?.replaceAll('50%','requested probability')}:{}),expiry:params.expiry};
  });
  // Different quote-quality passes can cross. An inconsistent tail should not
  // remove otherwise usable interior levels.
  const valid=levels.filter(x=>Number.isFinite(x.price));
  if(!isOutOfOrder(valid))return levels;
  const interior=valid.filter(row=>!isTail(row));
  if(isOutOfOrder(interior))return levels.map(unordered);
  const reference=interior.length?interior:valid;
  return levels.map(row=>isTail(row)&&reference.some(other=>
    (row.probability-other.probability)*(row.price-other.price)>0)?unordered(row):row);
}

function forecastCandidates(expirations, targets, index, now) {
  const target=targets[index];
  const start=index>0?(targets[index-1]+target)/2:-Infinity;
  const end=index+1<targets.length?(target+targets[index+1])/2:Infinity;
  const nearby=nearbyExpirations(expirations,target,now,index===targets.length-1?90:60)
    .filter(({time})=>time>start && time<=end);
  const selected=[];
  // Sample different weeks first so several daily listings do not crowd out a
  // nearby monthly contract. Fill unused slots with the closest remaining dates.
  for(const candidate of nearby){
    if(selected.every(({time})=>Math.abs(time-candidate.time)>=7*dayMs))selected.push(candidate);
    if(selected.length===3)break;
  }
  return [...selected,...nearby.filter(candidate=>!selected.includes(candidate))].slice(0,3).map(({expiry})=>expiry);
}

function forecastLiquidity(contracts, spot, now) {
  // Compare the same near-spot range regardless of how far the chain was fetched.
  const quotes=eligibleQuotes(contracts.filter(({strike})=>Math.abs(strike/spot-1)<=.20),now,.30);
  let score=0;
  for(const {quote,openInterest,openInterestDate} of quotes){
    const spread=(quote.ask-quote.bid)/((quote.ask+quote.bid)/2);
    const depth=Math.max(0,Math.min(quote.bidSize??0,quote.askSize??0));
    const age=now-Date.parse(openInterestDate);
    const interest=age>=0 && age<=7*dayMs ? Math.max(0,openInterest??0) : 0;
    score+=(1+Math.log1p(depth)+Math.log1p(interest)/2)/(1+10*spread);
  }
  return score/Math.max(8,quotes.length);
}

function compareForecastChains(a,b) {
  return a.interior-b.interior || a.priced-b.priced || a.standard-b.standard || a.liquidity-b.liquidity;
}

export async function loadOptionsProbability({request,symbol,rate,signal,now=Date.now()}){
  const listing=await request('expirations',{symbol},signal);
  const spot=listing.underlying?.value;
  if(!(spot>0))return {levels:[],message:'No Alpaca underlying quote is available.'};
  const results=[];
  const targets=probabilityHorizons.map(({months})=>horizonDate(months,now));
  for(const [index,horizon] of probabilityHorizons.entries()){
    const candidates=forecastCandidates(listing.expirations??[],targets,index,now);
    let best=null, failure='No listed expiration near this horizon', retryAfter, blocked=false;
    const probe=async (expiry,width)=>{
      try{
        const {contracts=[]}=await request('chain',{symbol,expiry,center:spot,width},signal);
        const rows=estimateOptionsProbabilityLevels(contracts,{spot,expiry,rate,now}).map(row=>({...horizon,...row,range:width}));
        const available=rows.filter(row=>Number.isFinite(row.price));
        const result={expiry,rows,interior:available.filter(row=>!isTail(row)).length,priced:available.length,
          standard:available.filter(row=>row.confidence==='standard').length,liquidity:forecastLiquidity(contracts,spot,now)};
        if(!best || compareForecastChains(result,best)>0)best=result;
      }catch(error){
        if(signal?.aborted)throw error;
        failure=error.message;
        blocked=[401,403,429].includes(error.status);
        if(error.status===429)retryAfter=error.retryAfter||60;
      }
    };
    for(const expiry of candidates){
      await probe(expiry,.30);
      if(blocked)break;
    }
    // Compare nearby expiries at the same width, then expand only the best
    // chain. At most five chain requests per horizon leave room for other tools.
    for(const width of [.80,.95]){
      if(!best || blocked || best.standard===probabilityBands.length)break;
      await probe(best.expiry,width);
    }
    results.push(...(best?.rows??probabilityBands.map(b=>({...horizon,...b,expiry:candidates[0],error:failure}))).map(x=>({...x,retryAfter})));
    if(blocked)break;
  }
  return {levels:results,spot};
}
