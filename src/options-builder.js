import {favoriteTrade,favoriteExpirations,matchFavoriteLegs} from './options-favorites.js';
import {MAX_LEGS, PRESETS, boxRate, expirationTime, expiryPnl, expiryStats, initialDebit,
  netGreeks, scenarioPnl, optionsScenarioDate} from './options-payoff.js';
import {nearestStrike, matchOrderedStrikes, strikeDomain, strikeTargets, groupStrikeTargets, strikeRulerTicks,
  strikeRangeRequest, coversStrikeRange} from './options-strike-ruler.js';
import {verticalEntryQuoteIssue,verticalQuoteIssue,verticalSpreadMetrics} from './options-vertical.js';
import {OPTION_QUOTE_METHODS,optionQuotePrice,usableOptionSnapshot,automaticOptionEntry,AWAITING_OPTION_ENTRY} from './options-quote-pricing.js';
import {OPTIONS_DEVICE_KEY, getOptionsDevice, optionsApiUrl, requestOptions} from './options-api.js';

const DAY = 86_400_000;
const QUOTE_METHOD_KEY='market-lens-option-quote-method-v1';
const quoteMethodDetails={
  mid:'Bid/ask midpoint on each leg.',
  last:'Most recent trade per leg. Legs can trade at different times.',
  market:'Entry uses ask for buys and bid for sells. The closing mark reverses those sides.'
};
const strikeBarModes={
  interest:'Open interest',
  depth:'Quote depth',
  off:'Off'
};
const strikeBarDetails={
  interest:'Reported open contracts at this expiration',
  depth:'Contracts on the smaller side of the latest two-sided quote',
  off:'Strike bars hidden'
};
const FAVORITES_KEY = 'market-lens-options-favorites-v1';
const EXPIRY_MONTH_COLORS=['#72d5c5','#f3ba76','#b6a5f4','#f19bb8','#8abbf8','#c4d888','#eea48d','#aad2f0'];
const PENDING_KEY = 'market-lens-options-device-pending-v1';
const devicePattern = /^[a-f0-9]{64}$/;
export const optionsApprovalLink = () => new URLSearchParams(location.hash.slice(1)).get('options-setup');
const randomDevice = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  byte => byte.toString(16).padStart(2,'0')).join('');

const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;');
const currency = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const dollars = n => n === Infinity ? 'Unlimited' : n === -Infinity ? 'Unbounded' :
  n == null ? '—' : currency.format(n);
const num = (n, digits = 2) => n == null ? '—' : Number(n).toFixed(digits);
const pct = n => n == null ? '—' : num(n * 100) + '%';
const premium = n => n == null ? '—' : dollars(Math.abs(n)) + (n < 0 ? ' credit' : ' debit');
const localDate = (t = Date.now()) => new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',dateStyle:'short'}).format(t);
const usTime = t => new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',
  month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(t));
const numeric = v => v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v);
const index = symbol => ['SPX','SPXW','XSP'].includes(symbol);
const maxLegMessage = 'The builder supports up to eight legs.';
const FIELDS = ['delta','gamma','theta','vega','rho'];
const feed = 'indicative';
const feedName = 'Alpaca indicative';
const quoteUnavailable = 'No quote';
const shortPrice = new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const expiryFormat = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const expiryDayFormat = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
const monthFormat = new Intl.DateTimeFormat('en-US',{month:'short',year:'2-digit',timeZone:'UTC'});
const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
const strikeLabel = leg => shortPrice.format(leg.strike)+(leg.type==='call'?'C':'P');
const listedLeg = leg => Boolean(leg.symbol||leg.resolveQuote);

function expirationMonthColor(date) {
  const year=Number(date?.slice(0,4)),month=Number(date?.slice(5,7));
  if(!Number.isInteger(year)||!Number.isInteger(month)||month<1||month>12)return '';
  return EXPIRY_MONTH_COLORS[(year*12+month-1)%EXPIRY_MONTH_COLORS.length];
}

function option(value, label = value, selected = false) {
  return '<option value="'+esc(value)+'"'+(selected?' selected':'')+'>'+esc(label)+'</option>';
}
function expiryLabel(leg) {
  if (!leg.root || !index(leg.root)) return '';
  return leg.root === 'SPX' ? 'SPX AM' : leg.root+' PM';
}
function quoteTimestamp(quote) {
  const time = typeof quote?.time==='number'?quote.time:Date.parse(quote?.time);
  if (!Number.isFinite(time)) return 'No quote';
  return usTime(time);
}
function validBook(quote) {
  return optionQuotePrice(quote,'mid','buy')?quote:null;
}
function quoteCells(leg) {
  const q=validBook(leg.quote),last=optionQuotePrice(leg.quote,'last',leg.side);
  const fallback=leg.entryMethod==='last'&&leg.awaitingEntry;
  if(q||last||fallback)return (q?esc(dollars(q.bid)+' / '+dollars(q.ask))+'<small>'+esc(quoteTimestamp(q))+'</small>':'')+
    (last?'<small>'+esc('Last '+dollars(last.price)+' · '+usTime(last.time))+'</small>':'')+
    (fallback?'<small>Entry estimated from Last</small>':'');
  return leg.symbol||leg.resolveQuote?quoteUnavailable:'—';
}
function graph({width, price, high, low, points, expiry, pointAt, focus, marker, roots}) {
  const w = width, h = width < 480 ? 275 : 345, l = width < 480 ? 58 : 72, r = 20, t = 24, b = 42;
  const axisMoney = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2});
  const x = v => l + (w-l-r) * (v-low)/(high-low);
  const min = Math.min(0,...points.flatMap(p => [p.at,p.end]));
  const max = Math.max(0,...points.flatMap(p => [p.at,p.end]));
  const padding = Math.max(1,(max-min)*0.11);
  const y = v => t + (h-t-b) * (max+padding-v)/(max-min+2*padding);
  const path = key => points.map((p,i) => (i?'L':'M')+x(p.x).toFixed(1)+' '+y(p[key]).toFixed(1)).join(' ');
  const zero = y(0);
  const area = path('end')+' L'+x(high)+' '+zero+' L'+x(low)+' '+zero+' Z';
  const clip = (id, top, height) => '<clipPath id="options-'+id+'"><rect x="'+l+'" y="'+top+'" width="'+(w-l-r)+'" height="'+height+'"/></clipPath>';
  const ticks = (n, min, max) => Array.from({length:n},(_,i) => min+(max-min)*i/(n-1));
  const yGrid = [...new Set(ticks(5,min,max))].map(v =>
    '<line x1="'+l+'" x2="'+(w-r)+'" y1="'+y(v)+'" y2="'+y(v)+'"/>'+
    '<text x="'+(l-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+esc(axisMoney.format(v))+'</text>').join('');
  const xGrid = ticks(width < 480 ? 4 : 6,low,high).map(v =>
    '<line y1="'+t+'" y2="'+(h-b)+'" x1="'+x(v)+'" x2="'+x(v)+'"/>'+
    '<text x="'+x(v)+'" y="'+(h-b+20)+'" text-anchor="middle">'+esc(axisMoney.format(v))+'</text>').join('');
  const spotLine = v => '<line y1="'+t+'" y2="'+(h-b)+'" x1="'+x(v)+'" x2="'+x(v)+'" class="options-reference"/>';
  return '<svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="Profit and loss versus underlying price">'+
    '<defs>'+clip('gain',t,zero-t)+clip('loss',zero,h-b-zero)+'</defs>'+
    '<g class="options-grid">'+yGrid+xGrid+'</g><line x1="'+l+'" x2="'+(w-r)+'" y1="'+y(0)+'" y2="'+y(0)+'" class="options-zero"/>'+
    (price >= low && price <= high ? spotLine(price) : '')+
    ['gain','loss'].map(kind => '<g class="options-'+kind+'" clip-path="url(#options-'+kind+')">'+
      '<path d="'+area+'" class="options-area"/><path d="'+path('end')+'" class="options-end"/></g>').join('')+
    roots.filter(value => value > low && value < high).map(value =>
      '<line x1="'+x(value)+'" x2="'+x(value)+'" y1="'+t+'" y2="'+(h-b)+'" class="options-breakeven"><title>'+
      esc('Breakeven '+dollars(value))+'</title></line>').join('')+
    (expiry ? '' : '<path d="'+path('at')+'" class="options-at"/>')+
    '<circle cx="'+x(focus)+'" cy="'+y(pointAt)+'" r="5" class="options-marker">'+
    '<title>'+esc(dollars(focus)+' underlying · '+dollars(pointAt)+' P&L')+'</title></circle>'+
    '<text x="'+(w-r)+'" y="'+(h-6)+'" text-anchor="end">Underlying price</text></svg>'+
    '<div class="options-chart-legend"><span class="end">'+esc(marker)+'</span>'+
    (expiry?'':'<span class="at">Selected date model</span>')+'</div>';
}

export function createOptionsBuilder({onPositionsChange=()=>{}}={}) {
  let root, timer, pending, pendingChain, expiryTimer, generation = 0;
  let ownerToken = getOptionsDevice(), expirations = [], chain = [], nextPoll = 0;
  let quoteRequest, quoteTimer, quoteError = '';
  let message = '', spotSource = '', drag, rollFrom, resize, groupAnchor = null;
  let docked = false, legEditor = null, expiryMoveFrom = null;
  const drafts=new Map();
  const chains=new Map(),chainCoverage=new Map(),receivedCoverage=new WeakMap();
  const rulerView={center:null,zoom:1,baseSpan:null};
  let rulerLoading,rulerTimer,strikeGesture=0;
  let favorites=[],loadedFavorite=null;
  try{
    const stored=JSON.parse(localStorage.getItem(FAVORITES_KEY));
    if(Array.isArray(stored))favorites=stored.filter(item=>item?.id&&item.name&&Array.isArray(item.template)&&item.template.length);
  }catch{}
  let quoteMethod='mid';
  try{
    const stored=localStorage.getItem(QUOTE_METHOD_KEY);
    if(Object.hasOwn(OPTION_QUOTE_METHODS,stored))quoteMethod=stored;
  }catch{}
  const state = {
    quoteMethod,strikeBars:'interest',
    symbol:'SPY', price:'', width:'0.15', expiry:'', legs:[], fee:'0', package:'', preset:'',
    iv:'25', shift:'0', rate:'4', dividend:'0', focus:50, time:100, chartRange:18, view:'graph',
    vertical:{type:'call',structure:'debit',side1:'buy',side2:'sell',strike1:'',strike2:'',
      entry1:'',entry2:'',manualEntry1:false,manualEntry2:false,quantity:'1',expiry:''}
  };
  const $ = name => root.querySelector('[data-ob="'+name+'"]');
  const v = name => root.querySelector('#vertical-'+name);
  const manualExpiry = days => localDate(Date.now()+DAY*days);
  const active = () => root?.isConnected;
  const scenarioInputs=()=>({time:state.time,iv:numeric(state.iv),shift:numeric(state.shift),
    rate:numeric(state.rate),dividend:numeric(state.dividend)});
  // Share the position and scenario inputs with the chart's payoff curve.
  function chartPositions(symbol=state.symbol){
    const draft=symbol===state.symbol?state:drafts.get(symbol);
    return {symbol,feed,quoteMethod:state.quoteMethod,fee:numeric(state.fee),
      packagePremium:numeric(draft?.package),scenario:scenarioInputs(),legs:(draft?.legs??[]).map(leg=>({
        strike:numeric(leg.strike),side:leg.side,type:leg.type,expiry:leg.expiry,quantity:numeric(leg.quantity),
        entry:numeric(leg.entry),multiplier:numeric(leg.multiplier),root:leg.root,symbol:leg.symbol,
        awaitingEntry:Boolean(leg.awaitingEntry&&!leg.manualEntry),entryMethod:leg.entryMethod??null,
        quote:leg.quote?{bid:numeric(leg.quote.bid),ask:numeric(leg.quote.ask),time:leg.quote.time??null,
          last:numeric(leg.quote.last),tradeTime:leg.quote.tradeTime??null,iv:numeric(leg.quote.iv)}:null
      }))};
  }
  let lastChartPositions='';
  function publishChartPositions(){
    const snapshot=chartPositions(),key=JSON.stringify(snapshot);
    if(key!==lastChartPositions){lastChartPositions=key;onPositionsChange(snapshot);}
  }
  const setMessage = value => {
    message = value;
    if (active()) $('status').textContent = message;
  };
  const cancel = () => {
    clearTimeout(expiryTimer);
    clearTimeout(rulerTimer);
    rulerLoading?.abort();
    rulerLoading=null;
    strikeGesture++;
    expiryTimer = undefined;
    generation++;
    pending?.abort();
    pending = pendingChain = null;
  };
  const tradeExpiry = () => {
    const first=state.legs[0]?.expiry;
    return first && state.legs.every(leg=>leg.expiry===first) ? first : null;
  };
  const newLegExpiry = () => tradeExpiry() || state.expiry || manualExpiry(30);
  const clearPackage = () => { state.package = $('package').value = ''; };
  function endGesture() {
    clearTimeout(drag?.hold);
    if(drag?.kind==='pan')$('ruler').classList.remove('is-panning');
    drag = null;
  }
  function cancelQuotes() {
    clearTimeout(quoteTimer);
    quoteRequest?.abort();
    quoteRequest = null;
  }
  function resetQuotes() {
    cancel();
    cancelQuotes();
    quoteError = '';
    endGesture();
    chain = [];
    chains.clear();
    chainCoverage.clear();
    rollFrom = expiryMoveFrom = null;
    expirations = [];
    nextPoll = 0;
  }
  function switchSymbol(symbol,chartPrice){
    if(symbol===state.symbol)return;
    if(state.legs.length||state.package!==''||spotSource==='Manual reference'){
      drafts.set(state.symbol,{legs:state.legs,package:state.package,price:state.price,
        expiry:state.expiry,spotSource,groupAnchor,loadedFavorite});
    }
    resetQuotes();
    legEditor?.request?.abort();
    legEditor=null;
    const draft=drafts.get(symbol);
    drafts.delete(symbol);
    const hasChartPrice=Number.isFinite(chartPrice)&&chartPrice>0;
    state.symbol=symbol;
    state.price=draft?.price||(hasChartPrice?String(chartPrice):'');
    spotSource=draft?.price?draft.spotSource:hasChartPrice?'Chart Lab close':'';
    state.expiry=draft?.expiry??'';
    state.legs=draft?.legs??[];
    state.package=draft?.package??'';
    groupAnchor=draft?.groupAnchor??null;
    loadedFavorite=draft?.loadedFavorite??null;
    Object.assign(state.vertical,{strike1:'',strike2:'',entry1:'',entry2:'',
      manualEntry1:false,manualEntry2:false,expiry:''});
    resetRuler();
    setMessage('');
    if(!active())return;
    $('leg-editor').close();
    $('symbol').value=state.symbol;
    $('price').value=state.price;
    $('spot-source').textContent=spotSource;
    $('package').value=state.package;
    renderExpiry();
    renderLegs();
    renderQuoteViews();
    renderRuler();
    if(ownerToken)void refreshChain({discover:true});
    else setMessage('Use your quote link to load Alpaca prices.');
  }
  async function approveBrowser(code) {
    if (!devicePattern.test(code)) return setMessage('This setup link is invalid.');
    const device = ownerToken || getOptionsDevice(PENDING_KEY) || randomDevice();
    try {
      localStorage.setItem(PENDING_KEY,device);
    } catch {
      return setMessage('Enable site storage in this browser, then reopen the private setup link.');
    }
    cancel();
    const current = generation;
    pending = new AbortController();
    setMessage('Connecting to Alpaca quotes…');
    try {
      const response = await fetch(optionsApiUrl('device',root.dataset.worker),{method:'POST',headers:{
        Authorization:'Bearer '+device,'X-Options-Approval':code
      },signal:pending.signal,cache:'no-store'});
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Browser setup could not be completed. Reopen your setup link to retry.');
      }
      localStorage.setItem(OPTIONS_DEVICE_KEY,device);
      localStorage.removeItem(PENDING_KEY);
      ownerToken = device;
      history.replaceState(history.state,'',location.pathname+location.search);
      if (current === generation) void refreshChain({discover:true});
    } catch (error) {
      if (current === generation && error.name !== 'AbortError') setMessage(error.message);
    } finally { endRequest(current); }
  }
  async function request(path,params,signal) {
    try {
      return await requestOptions(path,params,signal,{worker:root.dataset.worker,token:ownerToken,feed});
    } catch(error) {
      if (error.status===429&&!signal.aborted) nextPoll=Date.now()+1000*error.retryAfter;
      throw error;
    }
  }
  function endRequest(current) {
    if (generation === current) pending = pendingChain = null;
  }
  async function loadChain(expiry, signal, strikes = [], range) {
    const spot=numeric(state.price);
    const selection=range?strikeRangeRequest(range):{
      center:spot,width:Math.min(1,Math.max(Number(state.width),...strikes.map(strike=>Math.abs(strike/spot-1)+.001)))
    };
    const {center,width}=selection;
    const rows=(await request('chain',{symbol:state.symbol,expiry,center,width},
      AbortSignal.any([signal,AbortSignal.timeout(15_000)]))).contracts || [];
    receivedCoverage.set(rows,selection.coverage??{low:center*(1-width),high:center*(1+width)});
    return rows;
  }
  function cacheChain(expiry,rows,extend=false){
    const range=receivedCoverage.get(rows);
    const previous=extend?chains.get(expiry)||[]:[];
    const merged=extend?[...new Map([...previous,...rows].map(row=>[row.symbol,row])).values()]
      .sort((a,b)=>a.strike-b.strike):rows;
    const intervals=extend?chainCoverage.get(expiry)||[]:[];
    chainCoverage.set(expiry,range?[...intervals,range]:intervals);
    chains.set(expiry,merged);
    return merged;
  }

  function loadRulerStrikes(bounds,dates){
    if(!active()||!ownerToken||pending||expiryTimer!==undefined||Date.now()<nextPoll||!(numeric(state.price)>0))return null;
    const range={low:clamp(bounds.low,.01,999_999.99),high:clamp(bounds.high,.02,1e6)};
    const missing=[...new Set(dates)].filter(date=>expirations.includes(date)&&
      !coversStrikeRange(chainCoverage.get(date)||[],range));
    if(!missing.length)return null;
    rulerLoading?.abort();
    const controller=rulerLoading=new AbortController(),{signal}=controller;
    const view=rulerDomain();
    const pad=Math.max((range.high-range.low)*.18,view?(view.high-view.low)*.1:0,.01);
    const requested={low:range.low-pad,high:range.high+pad};
    return Promise.all(missing.map(async date=>[date,await loadChain(date,signal,[],requested)]))
      .then(results=>{
        if(signal.aborted||!active())return false;
        for(const [date,rows] of results){
          const merged=cacheChain(date,rows,true);
          if(date===state.expiry)chain=merged;
        }
        renderChain();
        if(!drag)renderRuler();
        return true;
      }).catch(error=>{
        if(!signal.aborted&&active())setMessage('Could not load more strikes. '+error.message);
        return false;
      }).finally(()=>{
        if(rulerLoading===controller)rulerLoading=null;
        controller.abort();
      });
  }
  function queueRulerStrikes(){
    clearTimeout(rulerTimer);
    rulerTimer=setTimeout(()=>{
      const domain=rulerDomain();
      if(domain&&!drag)void loadRulerStrikes(domain,[state.expiry,...state.legs.map(leg=>leg.expiry)]);
    },220);
  }
  function queueExpiryRefresh(delay,retry){
    clearTimeout(expiryTimer);
    expiryTimer=setTimeout(()=>{
      expiryTimer=undefined;
      if(active())void refreshChain({selected:true,retry});
    },delay);
  }
  async function refreshChain({discover = false,selected = false,retry = true} = {}) {
    if (!ownerToken) return setMessage('Use your quote link to load Alpaca prices.');
    if (Date.now() < nextPoll) {
      if(selected&&retry){
        queueExpiryRefresh(nextPoll-Date.now()+100,false);
        return setMessage('Quote limit reached. The selected expiration will retry at '+usTime(nextPoll)+'.');
      }
      return setMessage('Quote limit reached. Try the selected expiration after '+usTime(nextPoll)+'.');
    }
    cancel();
    cancelQuotes();
    const current = generation;
    pending = pendingChain = new AbortController();
    const {signal} = pending;
    setMessage('Loading Alpaca '+(discover?'expirations…':'chain…'));
    try {
      if (discover) {
        const data = await request('expirations',{symbol:state.symbol},signal);
        if (current !== generation) return;
        expirations = data.expirations || [];
        if(!expirations.includes(state.expiry)){
          state.expiry=expirations[0]||'';
          rollFrom=null;
        }
        if (data.underlying?.value && spotSource!=='Manual reference') {
          state.price = String(data.underlying.value);
          $('price').value = state.price;
          $('spot-source').textContent = spotSource = data.underlying.feed+' · '+quoteTimestamp({time:data.underlying.time});
        }
        renderExpiry();
      }
      if (!state.expiry || !(numeric(state.price) > 0)) {
        setMessage(expirations.length ? 'Enter an underlying reference price to load the chain.' :
          'No supported expirations returned for '+state.symbol+'.');
        return;
      }
      const strikes=rollFrom ? state.legs.filter(leg=>leg.expiry===rollFrom.date&&listedLeg(leg))
        .map(leg=>Number(leg.strike)) : [];
      const data = await loadChain(state.expiry,signal,strikes);
      if (current !== generation) return;
      chain = cacheChain(state.expiry,data);
      const rolled = rollLegs(data);
      setMessage(chain.some(row=>usableOptionSnapshot(row.quote)) ? feedName+' · '+chain.length+' contracts' :
        'Alpaca returned no indicative options prices in this strike range.');
      if (rolled) setMessage(message+' · '+rolled);
      setLegQuotes(new Map(chain.map(row=>[row.symbol,usableOptionSnapshot(row.quote)])));
      renderQuoteViews();
      renderRuler();
    } catch (error) {
      if (current === generation && error.name !== 'AbortError') {
        renderChain();
        renderRuler();
        const transient=error.status===429||error.status>=500||error.name==='TimeoutError'||error instanceof TypeError;
        if(selected&&retry&&transient){
          const wait=Math.max(750,nextPoll-Date.now()+100);
          queueExpiryRefresh(wait,false);
          setMessage(error.status===429?'Quote limit reached. The selected expiration will retry at '+usTime(nextPoll)+'.':
            'Could not load the selected expiration. Retrying…');
        }else setMessage(selected?'Could not apply the selected expiration. '+error.message+' Tap the date to retry.':error.message);
      }
    } finally {
      endRequest(current);
      if(current===generation)queueQuotes();
    }
  }
  function quotePrice(quote,side,method=state.quoteMethod){
    return optionQuotePrice(quote,method,side);
  }
  function automaticPrice(leg,method=state.quoteMethod){
    const price=quotePrice(leg.quote,leg.side,method)?.price;
    return price==null?'':Number(price.toFixed(4));
  }
  function setAutomaticEntry(leg,i){
    const price=automaticOptionEntry(leg.quote,state.quoteMethod,leg.side);
    leg.entry=price?Number(price.price.toFixed(4)):'';
    leg.entryMethod=price?.method??null;
    leg.awaitingEntry=leg.entryMethod!==state.quoteMethod;
    if(i==null)return;
    const input=$('legs').querySelector('[data-field="entry"][data-leg="'+i+'"]');
    if(input)input.value=leg.entry;
  }
  function setLegQuotes(quotes) {
    state.legs.forEach((leg,i)=>{
      if(!quotes.has(leg.symbol))return;
      leg.quote=quotes.get(leg.symbol);
      if(leg.awaitingEntry&&!leg.manualEntry&&
        (leg.entry===''||quotePrice(leg.quote,leg.side)))setAutomaticEntry(leg,i);
    });
  }
  function replaceQuotes(quotes) {
    setLegQuotes(quotes);
    const updated = rows => rows.map(row=>quotes.has(row.symbol)?{...row,quote:quotes.get(row.symbol)}:row);
    for(const [expiry,rows] of chains)chains.set(expiry,updated(rows));
    chain=chains.get(state.expiry) || updated(chain);
  }

  function renderQuoteViews() {
    $('legs').querySelectorAll('[data-quote-row]').forEach(cell=>{
      cell.innerHTML=quoteCells(state.legs[cell.dataset.quoteRow]);
    });
    const missing=state.legs.some(leg=>(leg.symbol||leg.resolveQuote)&&!quotePrice(leg.quote,leg.side));
    const fallback=state.legs.some(leg=>leg.awaitingEntry&&leg.entryMethod==='last');
    const status=$('quote-status');
    const detail=fallback?'Entry estimated from Last while Mid quotes are unavailable.':
      missing?'Indicative options prices unavailable for one or more legs.':'';
    status.textContent=fallback?[quoteError,detail].filter(Boolean).join(' '):quoteError||detail;
    status.hidden=!status.textContent;
    renderChain();
    if(state.strikeBars==='depth')renderStrikeBars(rulerDomain());
    refreshMarks();
  }

  function queueQuotes() {
    cancelQuotes();
    if(active()&&ownerToken)quoteTimer=setTimeout(()=>void poll(),120);
  }

  async function poll(force = false) {
    if (!active() || !ownerToken || quoteRequest || pending || expiryTimer!==undefined ||
      document.hidden || Date.now() < nextPoll) return;
    const lookup=state.legs.filter(leg=>leg.resolveQuote&&!leg.symbol&&numeric(leg.strike)>0&&
      /^\d{4}-\d{2}-\d{2}$/.test(leg.expiry));
    const selected=()=>[...new Set([...state.legs.map(leg=>leg.symbol),
      verticalRow(state.vertical.strike1)?.symbol,verticalRow(state.vertical.strike2)?.symbol].filter(Boolean))];
    if(!selected().length&&!lookup.length){
      if(force)await refreshChain({discover:!expirations.length});
      return;
    }
    const controller=quoteRequest=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)]);
    try {
      for(const expiry of new Set(lookup.map(leg=>leg.expiry))){
        const legs=lookup.filter(leg=>leg.expiry===expiry);
        const cached=contractsFor(legs[0]);
        const rows=legs.every(leg=>matchingContract(cached,leg,expiry))?cached:
          await loadChain(expiry,signal,legs.map(leg=>Number(leg.strike)));
        if(controller.signal.aborted||!active())return;
        if(rows!==cached)cacheChain(expiry,rows,true);
        for(const leg of legs){
          const row=matchingContract(rows,leg,expiry);
          if(row)Object.assign(leg,{symbol:row.symbol,root:row.root,multiplier:row.multiplier,resolveQuote:false});
        }
      }
      const symbols=selected();
      const batches=[];
      for(let i=0;i<symbols.length;i+=MAX_LEGS)batches.push(symbols.slice(i,i+MAX_LEGS));
      const results=await Promise.all(batches.map(batch=>request('snapshots',{symbols:batch.join(',')},signal)));
      if(controller.signal.aborted||!active())return;
      const quotes=Object.assign({},...results.map(data=>data.quotes));
      replaceQuotes(new Map(symbols.map(symbol=>[symbol,usableOptionSnapshot(quotes[symbol])])));
      const unavailable=symbols.some(symbol=>!usableOptionSnapshot(quotes[symbol])) ||
        state.legs.some(leg=>leg.resolveQuote);
      quoteError=unavailable?'Indicative options prices unavailable for one or more selected contracts.':'';
      if(force&&!unavailable)setMessage(feedName+' · selected quotes refreshed');
      renderQuoteViews();
    } catch (error) {
      if(controller.signal.aborted||!active())return;
      replaceQuotes(new Map(selected().map(symbol=>[symbol,null])));
      quoteError=error.message;
      renderQuoteViews();
    } finally {
      if(quoteRequest===controller)quoteRequest=null;
      controller.abort();
    }
  }

  const formattedExpiry=date=>expiryFormat.format(new Date(date+'T00:00Z'));
  function selectExpiry(date,{moveGroup=false}={}) {
    if(!date)return;
    const dates=activeExpirations();
    if(moveGroup&&dates.has(date)){
      cancel();
      rollFrom=null;
      expiryMoveFrom=expiryMoveFrom===date?null:date;
      renderExpiryStrip();
      setMessage(expiryMoveFrom?'Choose a new expiration for '+formattedExpiry(date)+'.':'Expiration move canceled.');
      queueQuotes();
      return;
    }
    const groupFrom=moveGroup&&dates.has(expiryMoveFrom)?expiryMoveFrom:null;
    const previous=groupFrom||tradeExpiry();
    const listed=previous&&state.legs.some(leg=>leg.expiry===previous&&listedLeg(leg));
    if(listed&&!ownerToken)return setMessage('Connect option quotes to move this listed trade.');
    if(groupFrom&&listed&&!expirations.includes(date))return setMessage('Choose a listed expiration.');
    expiryMoveFrom=groupFrom;
    if(date===state.expiry&&!groupFrom){
      renderExpiryStrip();
      if(ownerToken&&!pendingChain&&expiryTimer===undefined&&(!chain.length||listed&&previous!==date)){
        cancel();
        rollFrom=listed&&previous!==date?{date:previous}:null;
        setMessage('Loading selected expiration…');
        queueExpiryRefresh(0,true);
      }
      return;
    }
    cancelQuotes();
    cancel();
    rollFrom = listed && previous!==date ? {date:previous,group:Boolean(groupFrom)} : null;
    state.expiry = date;
    chain = [];
    if(previous&&!listed){
      state.legs=state.legs.map(leg=>leg.expiry===previous?{...leg,expiry:date}:leg);
      expiryMoveFrom=null;
      if(groupFrom)clearPackage();
      updatePositions();
      setMessage(groupFrom?'Moved '+formattedExpiry(previous)+' legs to '+formattedExpiry(date)+'.':
        'Trade moved to '+formattedExpiry(date)+'.');
    }
    renderExpiry();
    renderChain();
    renderRuler();
    if(ownerToken){
      setMessage('Loading selected expiration…');
      queueExpiryRefresh(120,true);
    }
  }
  function matchingContract(contracts,leg,expiry) {
    return contracts.find(row=>row.expiry===expiry&&row.type===leg.type&&(!leg.root||row.root===leg.root)&&
      Number(row.strike)===Number(leg.strike));
  }
  function rollLegs(contracts) {
    const roll=rollFrom;
    rollFrom=null;
    if(!roll||roll.date===state.expiry)return '';
    const previous=roll.date;
    if(roll.group){
      if(expiryMoveFrom!==previous||!activeExpirations().has(previous))return '';
      if(state.legs.some(leg=>leg.expiry===state.expiry))return 'Choose an unused expiration to move these legs.';
      const replacements=state.legs.map(leg=>{
        if(leg.expiry!==previous)return leg;
        if(!listedLeg(leg))return {...leg,expiry:state.expiry};
        const row=matchingContract(contracts.filter(row=>row.symbol&&(row.multiplier??100)===(leg.multiplier??100)),leg,state.expiry);
        return row&&marketLeg(row,leg.side,leg.quantity);
      });
      if(replacements.some(leg=>!leg))return 'Legs kept their original expiration. The selected date is missing a matching contract.';
      state.legs=replacements;
      expiryMoveFrom=null;
      clearPackage();
      renderLegs();
      return 'Moved '+formattedExpiry(previous)+' legs to '+formattedExpiry(state.expiry)+'.';
    }
    if(tradeExpiry()!==previous)return '';
    const strikes=state.legs.map(leg=>Number(leg.strike));
    const replacements=matchOrderedStrikes(strikes,i=>{
      const leg=state.legs[i];
      return listedLeg(leg)?contracts.filter(row=>row.symbol&&row.expiry===state.expiry&&
        row.type===leg.type&&(!leg.root||row.root===leg.root)&&(row.multiplier??100)===(leg.multiplier??100)):[leg];
    },(i,row)=>Math.abs(Number(row.strike)-strikes[i]));
    if(!replacements)return 'Trade kept its original expiration. The selected date has no listed setup that preserves the strike order.';
    const changes=replacements.flatMap((row,i)=>Number(row.strike)===strikes[i]?[]:
      [strikeLabel(state.legs[i])+' → '+strikeLabel(row)]);
    state.legs=state.legs.map((leg,i)=>listedLeg(leg)?marketLeg(replacements[i],leg.side,leg.quantity):{...leg,expiry:state.expiry});
    clearPackage();
    renderLegs();
    return 'Trade moved to '+expiryFormat.format(new Date(state.expiry+'T00:00Z'))+'.'+
      (changes.length?' Used nearby strikes ('+changes.join(', ')+').':'');
  }
  function renderExpiry() {
    $('expiry').innerHTML = expirations.length ? expirations.map(date => option(date,date,date===state.expiry)).join('') :
      option('','No expirations loaded');
    renderExpiryStrip();
    renderVertical();
  }
  function renderExpiryStrip(){
    const strip = $('expiry-strip');
    const activeDates=activeExpirations();
    const dates=[...new Set([...expirations,...activeDates])].sort();
    const layout=JSON.stringify([docked,dates,Boolean(expirations.length)]);
    if(strip.dataset.layout===layout){
      renderActiveExpirations(activeDates);
      const manual=$('manual-expiry');
      if(manual)manual.value=state.expiry||tradeExpiry()||'';
      return;
    }
    strip.dataset.layout=layout;
    delete strip.dataset.activeDates;
    const left = strip.scrollLeft, top = strip.scrollTop;
    const hadFocus = strip.contains(document.activeElement);
    const groups = new Map();
    for (const date of dates) {
      const month = date.slice(0,7);
      if (!groups.has(month)) groups.set(month,[]);
      groups.get(month).push(date);
    }
    strip.innerHTML = groups.size ? [...groups].map(([month,dates]) =>
      '<div class="options-month" style="--expiry-color:'+expirationMonthColor(month)+'">'+
      (docked?'':'<span class="options-month-title">'+esc(monthFormat.format(new Date(month+'-01T00:00Z')))+'</span>')+
      '<div class="options-month-dates">'+dates.map(date=>{
        const day=new Date(date+'T00:00Z');
        const label=docked?'<span>'+esc(expiryDayFormat.format(day))+'</span><small class="options-month-year">’'+
          esc(date.slice(2,4))+'</small>':Number(date.slice(-2));
        return '<button type="button" data-expiry-day="'+esc(date)+'" aria-label="'+esc(expiryFormat.format(day))+
          '" aria-pressed="false">'+label+'</button>';
      }).join('')+'</div></div>').join('') : '';
    if(!expirations.length)strip.insertAdjacentHTML('beforeend',
      '<label class="field options-manual-expiry">Expiration date<input data-ob="manual-expiry" type="date" value="'+esc(state.expiry||tradeExpiry()||'')+'"></label>');
    renderActiveExpirations(activeDates);
    strip.scrollLeft = left;
    strip.scrollTop = top;
    const selected = strip.querySelector('[aria-pressed="true"]');
    if (selected) {
      if (hadFocus) selected.focus({preventScroll:true});
      const bounds = strip.getBoundingClientRect(), chip = selected.getBoundingClientRect();
      if (chip.left < bounds.left || chip.right > bounds.right) strip.scrollLeft += chip.left - bounds.left;
      if (docked && (chip.top < bounds.top || chip.bottom > bounds.bottom)) strip.scrollTop += chip.top - bounds.top;
    }
  }
  function activeExpirations(){
    const dates=new Set(state.legs.map(leg=>leg.expiry).filter(Boolean));
    return dates.size>1?dates:new Set();
  }
  function renderActiveExpirations(dates){
    const strip=$('expiry-strip');
    if(!dates.has(expiryMoveFrom))expiryMoveFrom=null;
    const selected=expiryMoveFrom||state.expiry;
    const key=JSON.stringify([selected,expiryMoveFrom,[...dates]]);
    if(strip.dataset.activeDates===key)return;
    strip.dataset.activeDates=key;
    $('expiry-mode').textContent=expiryMoveFrom?'Pick a new date':dates.size?'Pick a leg date':'';
    for(const button of strip.querySelectorAll('[data-expiry-day]')){
      const date=button.dataset.expiryDay;
      button.toggleAttribute('data-active-expiry',dates.has(date));
      button.toggleAttribute('data-expiry-source',date===expiryMoveFrom);
      button.setAttribute('aria-pressed',String(date===selected));
      button.title=dates.has(date)?'Select legs expiring '+formattedExpiry(date):formattedExpiry(date);
    }
  }
  function strategyAnchor() {
    const strikes=state.legs.map(leg=>numeric(leg.strike)).filter(value=>value>0);
    return groupAnchor ?? (numeric(state.price)>0?numeric(state.price):strikes.length?strikes.reduce((sum,n)=>sum+n,0)/strikes.length:null);
  }
  function defaultRulerDomain() {
    const strikes=state.legs.map(leg=>numeric(leg.strike)).filter(value=>value>0);
    const anchor=strategyAnchor();if(anchor>0)strikes.push(anchor);
    return strikeDomain(numeric(state.price),strikes,chain);
  }
  function rulerDomain() {
    const base=defaultRulerDomain();
    if(!base)return null;
    const span=Math.min(999_999,(rulerView.baseSpan??(base.high-base.low))/rulerView.zoom);
    const center=rulerView.center??(base.low+base.high)/2;
    const low=clamp(center-span/2,.01,1e6-span);
    return {low,high:low+span};
  }
  const inRuler=(strike,{low,high})=>strike>=low&&strike<=high;
  function resetRuler(){
    rulerView.center=null;
    rulerView.baseSpan=null;
    rulerView.zoom=1;
    if(root)$('strike-zoom').value=1;
  }
  function lockRulerScale({low,high}){
    rulerView.baseSpan??=(high-low)*rulerView.zoom;
  }
  function followStrike(strike,domain){
    if(!inRuler(strike,domain)){
      lockRulerScale(domain);
      rulerView.center=strike;
    }
  }
  const positionPct = (strike,{low,high}) => 7 + 86 * clamp((strike-low)/(high-low),0,1);
  function strikeChip(leg,i,side) {
    const color=expirationMonthColor(leg.expiry);
    return '<button type="button" class="options-strike-chip '+side+'" data-strike-leg="'+i+
      '" data-strike-type="'+esc(leg.type)+'" aria-label="Move leg '+(i+1)+' strike, '+esc(strikeLabel(leg))+'" aria-haspopup="dialog" title="Hold to edit, or press Enter">'+
      '<span data-flip="'+i+'">'+(side==='buy'?'B':'S')+' · </span><span>'+esc(strikeLabel(leg))+'</span><small'+
      (color?' style="--expiry-color:'+color+'"':'')+'>'+esc(leg.expiry?.slice(5) ?? '')+'</small></button>';
  }

  function renderStrikeBars(domain) {
    const layer=$('strike-bars');
    if(!domain||!layer)return;
    const mode=state.strikeBars;
    const levels=new Map();
    if(mode!=='off')for(const row of chain){
      const strike=numeric(row.strike);
      if(row.expiry!==state.expiry||strike==null||!inRuler(strike,domain)||!['call','put'].includes(row.type))continue;
      const quote=mode==='depth'?validBook(row.quote):null;
      const count=mode==='interest'?numeric(row.openInterest):
        quote?.bid>0?Math.min(numeric(quote.bidSize)??0,numeric(quote.askSize)??0):0;
      if(!(count>0))continue;
      const level=levels.get(strike)??{call:0,put:0};
      level[row.type]+=count;
      levels.set(strike,level);
    }
    const marks=[...levels].flatMap(([strike,{call,put}])=>[
      {strike,type:'call',count:call},{strike,type:'put',count:put}
    ]).filter(mark=>mark.count>0);
    const max=marks.reduce((largest,mark)=>Math.max(largest,mark.count),0);
    layer.toggleAttribute('data-active',max>0);
    layer.setAttribute('aria-hidden',String(!max));
    layer.setAttribute('aria-label',strikeBarModes[mode]+' by strike · '+state.expiry+
      (docked?' · Calls left, puts right':' · Calls above, puts below'));
    layer.innerHTML=marks.map(({strike,type,count})=>{
      const position=10*positionPct(strike,domain);
      const length=Math.max(docked?5:20,410*count/max);
      const call=type==='call';
      const [x,y,width,height]=docked?
        [call?455-length:545,1000-position-4,length,8]:
        [position-2,call?500-length:500,4,length];
      return '<rect class="options-strike-'+type+'" data-activity-strike="'+strike+'" data-activity-count="'+count+
        '" x="'+x+'" y="'+y+'" width="'+width+'" height="'+height+'"></rect>';
    }).join('');
    const legend=$('strike-bar-legend');
    legend.hidden=mode==='off';
    $('strike-bar-key').hidden=!max;
    const note=$('strike-bar-note');
    note.textContent=max?'':chain.length?'No '+strikeBarModes[mode].toLowerCase()+' in view':'No strike data loaded';
  }

  function renderRuler(focusIndex) {
    if (drag&&drag.kind!=='pan') return;
    const ruler = $('ruler');
    const focused=document.activeElement;
    const panFocused=ruler.contains(focused)&&focused.matches('[data-strike-pan]');
    focusIndex??=ruler.contains(focused)?focused.dataset.strikeLeg:undefined;
    const domain = rulerDomain();
    $('position-count').textContent = state.legs.length;
    $('strike-zoom').disabled=!domain;
    $('strike-zoom').setAttribute('aria-valuetext',rulerView.zoom+'×');
    $('ruler-reset').disabled=!domain;
    renderExpiryStrip();
    renderFavorites();
    if (!domain) {
      $('strike-bar-legend').hidden=true;
      ruler.innerHTML = '<div class="options-ruler-empty">Enter an underlying price or add a position to set the strike range.</div>';
      return;
    }
    const spot = numeric(state.price), anchor = strategyAnchor();
    const visible = state.legs.map((leg,i)=>({leg,i})).filter(({leg}) => inRuler(Number(leg.strike),domain));
    const allValid=state.legs.length&&state.legs.every(leg=>numeric(leg.strike)>0);
    const groupHandle=anchor>0&&allValid?'<button type="button" class="options-group-handle" data-shift-group style="--strike-x:'+
      positionPct(anchor,domain)+'%" aria-label="Move all option strikes" title="Drag to shift all legs together">'+
      '<span aria-hidden="true">'+(docked?'↕':'↔')+'</span><span data-group-value>'+esc(shortPrice.format(anchor))+'</span></button>':'';
    const panAttributes=' data-strike-pan tabindex="0" aria-label="Pan strike ruler with arrow keys"';
    const pixels=docked?(ruler.querySelector('.options-dock-scale')?.clientHeight||268):ruler.clientWidth;
    const prices=strikeRulerTicks(domain,pixels*.86,docked?27:56);
    const labels=new Set(prices);
    const listedStrikes=new Set(chain.map(row=>row.strike));
    const minorTicks=[...listedStrikes].filter(strike=>inRuler(strike,domain)&&!labels.has(strike)).map(strike=>
      '<span class="options-tick-minor" data-listed-strike="'+strike+'" aria-hidden="true" style="--strike-x:'+
      positionPct(strike,domain)+'%"></span>').join('');
    const ticks=minorTicks+prices.map(value=>
      '<span class="options-tick" data-strike-tick="'+value+'" style="--strike-x:'+positionPct(value,domain)+'%">'+
      esc(shortPrice.format(value))+'</span>').join('');
    const spotMarker=inRuler(spot,domain)?'<span class="options-strike-spot" style="--strike-x:'+positionPct(spot,domain)+'%" title="'+esc('Underlying '+dollars(spot))+'"></span>':'';
    const bars='<svg class="options-strike-bars" data-ob="strike-bars" viewBox="0 0 1000 1000" '+
      'preserveAspectRatio="none" role="img"></svg>';
    if(docked){
      const markers=visible.map(({leg,i})=>'<div class="options-dock-marker '+leg.side+'" style="--strike-x:'+
        positionPct(Number(leg.strike),domain)+'%">'+strikeChip(leg,i,leg.side)+'</div>').join('');
      ruler.innerHTML='<div class="options-dock-scale"'+panAttributes+'>'+bars+ticks+spotMarker+markers+groupHandle+'</div>';
    }else{
      const lanes = {buy:[],sell:[]};
      const markers = {buy:[],sell:[]};
      const width = Math.max(1,ruler.clientWidth);
      for (const {leg,i} of visible) {
        const side = leg.side==='sell'?'sell':'buy';
        const x = positionPct(Number(leg.strike),domain);
        const center = clamp(x*width/100,Math.min(36,width/2),Math.max(width-36,width/2));
        const occupied = lanes[side];
        let lane = occupied.findIndex(used => used.every(value => Math.abs(value-center) >= 76));
        if (lane < 0) lane = occupied.push([])-1;
        occupied[lane].push(center);
        markers[side].push('<div class="options-strike-marker" style="--strike-x:'+x+'%;--strike-lane:'+lane+'">'+
          strikeChip(leg,i,side)+'</div>');
      }
      ruler.innerHTML = '<div class="options-strike-scale">'+
        '<div class="options-strike-lanes buy" style="--ruler-lanes:'+lanes.buy.length+'">'+markers.buy.join('')+'</div>'+
        '<div class="options-strike-axis"'+panAttributes+'>'+bars+ticks+spotMarker+groupHandle+
        '</div><div class="options-strike-lanes sell" style="--ruler-lanes:'+lanes.sell.length+'">'+markers.sell.join('')+'</div></div>';
    }
    renderStrikeBars(domain);
    if (focusIndex != null) ruler.querySelector('[data-strike-leg="'+focusIndex+'"]')?.focus({preventScroll:true});
    else if(panFocused)ruler.querySelector('[data-strike-pan]').focus({preventScroll:true});
  }

  function updatePositions(focusIndex) {
    renderLegs();
    renderRuler(focusIndex);
    refreshMarks();
    queueQuotes();
  }

  function removeLeg(i) {
    const leg = state.legs[i];
    if (!leg) return;
    state.legs.splice(i,1);
    clearPackage();
    if(!state.legs.length)groupAnchor=null;
    setMessage('Removed leg '+(i+1)+' ('+strikeLabel(leg)+').');
    updatePositions();
  }
  function flipLeg(i) {
    const leg = state.legs[i];
    if (!leg) return;
    leg.side = leg.side==='buy' ? 'sell' : 'buy';
    if(state.quoteMethod==='market'&&leg.symbol&&!leg.manualEntry)setAutomaticEntry(leg,i);
    setMessage('Leg '+(i+1)+' is now '+(leg.side==='buy'?'buy':'sell')+'.');
    updatePositions();
  }
  function contractsFor(leg) {
    return chains.get(leg.expiry) || (chain[0]?.expiry===leg.expiry?chain:[]);
  }
  function targetsFor(leg,domain) {
    return strikeTargets(leg,contractsFor(leg),domain);
  }
  function groupTargets(domain,anchor,desired=anchor) {
    const span=domain.high-domain.low;
    const reference=state.legs.find(leg=>leg.symbol);
    const shifts=reference?contractsFor(reference).filter(row=>row.type===reference.type&&row.root===reference.root)
      .map(row=>anchor+row.strike-Number(reference.strike)):[];
    return groupStrikeTargets(state.legs,contractsFor,{
      low:Math.max(.01,Math.min(domain.low,desired-span/2,anchor-span/2,...shifts)),
      high:Math.min(1e6,Math.max(domain.high,desired+span/2,anchor+span/2,...shifts))
    },anchor);
  }
  function groupPreview(target,legs=state.legs) {
    return legs.map((leg,i)=>changedLeg(leg,target.rows[i]));
  }
  function commitGroup(target,restoreFocus=false) {
    if(target?.delta){
      const repriced=state.legs.some(leg=>leg.symbol);
      cancel();
      state.legs=groupPreview(target);
      groupAnchor=target.strike;
      if(repriced)state.package=$('package').value='';
      setMessage('Shifted all '+state.legs.length+' legs by '+(target.delta>0?'+':'')+dollars(target.delta)+'. Spacing preserved. '+(repriced?'Listed quotes update automatically.':'Manual premiums retain your assumptions.'));
    }else setMessage('No shared strike shift available. Load a wider chain if needed.');
    updatePositions();
    if(restoreFocus)$('ruler').querySelector('[data-shift-group]')?.focus({preventScroll:true});
  }
  function changedLeg(leg,row) {
    if (row.strike === Number(leg.strike)) return leg;
    return leg.symbol ? marketLeg(row,leg.side,leg.quantity) : {...leg,strike:row.strike};
  }
  function commitStrike(i,row,restoreFocus) {
    if (!row || !state.legs[i]) return;
    const prior = state.legs[i];
    const next = changedLeg(prior,row);
    if (prior !== next) {
      state.legs[i] = next;
      if (prior.symbol && state.package !== '') state.package = $('package').value = '';
      setMessage((prior.symbol ? 'Listed' : 'Manual')+' strike set to '+strikeLabel(next)+'.');
    }
    updatePositions(restoreFocus ? i : undefined);
  }
  function openLegEditor(index) {
    const leg=state.legs[index],dialog=$('leg-editor');
    if(!leg||dialog.open)return;
    legEditor={index,leg};
    const dates=[...new Set([...expirations,leg.expiry].filter(Boolean))].sort();
    const expiry=leg.symbol && dates.length ?
      '<select name="expiry" required>'+dates.map(date=>option(date,expiryFormat.format(new Date(date+'T00:00Z')),date===leg.expiry)).join('')+'</select>' :
      '<input name="expiry" type="date" value="'+esc(leg.expiry)+'" required>';
    dialog.innerHTML='<form data-ob="leg-edit-form">'+
      '<header><div><small>'+esc(state.symbol)+'</small><h2 id="leg-edit-title">Edit leg '+(index+1)+'</h2></div>'+
      '<button type="button" class="chart-icon" data-ob="close-leg-edit" aria-label="Close leg editor">×</button></header>'+
      '<div class="options-leg-fields">'+
      '<label class="field">Side<select name="side">'+option('buy','Buy',leg.side==='buy')+option('sell','Sell',leg.side==='sell')+'</select></label>'+
      '<label class="field">Type<select name="type">'+option('call','Call',leg.type==='call')+option('put','Put',leg.type==='put')+'</select></label>'+
      '<label class="field">Strike<input name="strike" type="number" min=".01" max="1000000" step="any" value="'+esc(leg.strike)+'" required></label>'+
      '<label class="field">Expiration'+expiry+'</label>'+
      '<label class="field">Contracts<input name="quantity" type="number" min="1" max="10000" value="'+esc(leg.quantity)+'" required></label>'+
      '<label class="field">Entry per unit<input name="entry" type="number" min="0" max="1000000" step="any" value="'+esc(leg.entry)+'"></label>'+
      '</div><p data-ob="leg-edit-status" role="status"></p>'+
      '<footer><button type="button" class="btn ghost options-leg-remove" data-ob="remove-edited-leg">Remove leg</button>'+
      '<button type="submit" class="btn primary">Save leg</button></footer></form>';
    dialog.showModal();
  }
  async function saveLegEditor(event) {
    const form=event.target;
    if(form.dataset.ob!=='leg-edit-form')return;
    event.preventDefault();
    const editor=legEditor;
    if(!editor||editor.request)return;
    const {index,leg}=editor;
    const fields=Object.fromEntries(new FormData(form));
    const draft={...leg,...fields,strike:Number(fields.strike),quantity:Number(fields.quantity)};
    const changedContract=draft.expiry!==leg.expiry||draft.type!==leg.type||draft.strike!==Number(leg.strike);
    const status=$('leg-edit-status');
    if(state.legs[index]!==leg)return status.textContent='This leg changed. Reopen the editor to continue.';
    if(changedContract&&leg.symbol){
      let row=matchingContract(chains.get(draft.expiry)??[],draft,draft.expiry);
      if(!row){
        const request=new AbortController();
        editor.request=request;
        form.querySelector('[type=submit]').disabled=true;
        status.textContent='Loading matching contract…';
        try{
          const rows=await loadChain(draft.expiry,request.signal,[draft.strike]);
          if(legEditor!==editor||request.signal.aborted||!active()||!$('leg-editor').open)return;
          cacheChain(draft.expiry,rows,true);
          row=matchingContract(rows,draft,draft.expiry);
        }catch(error){
          if(!request.signal.aborted)status.textContent=error.message;
          return;
        }finally{
          editor.request=null;
          form.querySelector('[type=submit]').disabled=false;
        }
      }
      if(!row)return status.textContent='That strike and type are unavailable on the selected date.';
      if(state.legs[index]!==leg)return status.textContent='This leg changed. Reopen the editor to continue.';
      const replacement=marketLeg(row,draft.side,draft.quantity);
      const explicitEntry=draft.entry!==String(leg.entry??'');
      state.legs[index]={...replacement,entry:explicitEntry?draft.entry:replacement.entry,manualEntry:explicitEntry,entryMethod:explicitEntry?null:replacement.entryMethod,
        awaitingEntry:replacement.awaitingEntry&&!explicitEntry};
    }else{
      if(changedContract)draft.quote=null;
      if(draft.entry!==String(leg.entry??'')){draft.awaitingEntry=false;draft.manualEntry=true;draft.entryMethod=null;}
      else if(draft.side!==leg.side&&state.quoteMethod==='market'&&draft.symbol&&!draft.manualEntry){
        setAutomaticEntry(draft);
      }
      state.legs[index]=draft;
    }
    clearPackage();
    $('leg-editor').close();
    updatePositions(index);
    setMessage('Updated leg '+(index+1)+'.');
  }
  function startDrag(event) {
    if (drag||event.button!==0||event.target.closest('[data-flip]')) return;
    const track=event.target.closest('[data-strike-pan]');
    const measure=()=>docked?track.offsetHeight:$('ruler').getBoundingClientRect().width;
    const group=event.target.closest('[data-shift-group]');
    if(group){
      strikeGesture++;
      const domain=rulerDomain(),anchor=strategyAnchor();
      drag={kind:'group',pointer:event.pointerId,domain,anchor,targets:groupTargets(domain,anchor),
        legs:state.legs.slice(),marker:group,startX:event.clientX,startY:event.clientY,width:measure()};
      $('ruler').setPointerCapture(event.pointerId);
      group.classList.add('is-dragging');event.preventDefault();return;
    }
    const marker = event.target.closest('[data-strike-leg]');
    if(!marker){
      if(!track)return;
      strikeGesture++;
      const domain=rulerDomain();
      drag={kind:'pan',pointer:event.pointerId,domain,width:measure(),startX:event.clientX,startY:event.clientY,
        previousCenter:rulerView.center,previousSpan:rulerView.baseSpan};
      $('ruler').setPointerCapture(event.pointerId);
      $('ruler').classList.add('is-panning');
      event.preventDefault();
      return;
    }
    strikeGesture++;
    const i = Number(marker.dataset.strikeLeg);
    const leg = state.legs[i], domain = rulerDomain();
    const targets = targetsFor(leg,domain);
    drag = {pointer:event.pointerId,i,leg,marker,domain,targets,startX:event.clientX,
      startY:event.clientY,width:docked?marker.closest('.options-dock-scale').offsetHeight:measure()};
    const held=drag;
    drag.hold=setTimeout(()=>{
      if(drag!==held||!active())return;
      endGesture();
      renderRuler();
      openLegEditor(i);
    },480);
    $('ruler').setPointerCapture(event.pointerId);
    marker.classList.add('is-dragging');
    event.preventDefault();
  }
  function moveDrag(event) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const {startX,startY,width,leg,domain,targets,marker} = drag;
    const dx = event.clientX-startX, dy = event.clientY-startY;
    if(drag.kind==='pan'){
      const shift=(docked?dy:-dx)/Math.max(1,width*.86)*(domain.high-domain.low);
      lockRulerScale(domain);
      rulerView.center=clamp((domain.high+domain.low)/2+shift,.01,1e6);
      drag.moved=true;
      renderRuler();
      return;
    }
    if(drag.kind==='group'){
      if(!drag.intent&&Math.max(Math.abs(dx),Math.abs(dy))>=5)drag.intent=docked||Math.abs(dy)>Math.abs(dx)*1.5?'vertical':'horizontal';
      if(!drag.intent)return;
      const shift=docked||drag.intent==='vertical'?-dy:dx;
      drag.desired=clamp(drag.anchor+shift/Math.max(1,width*.86)*(domain.high-domain.low),.01,1e6);
      const target=nearestStrike(targets,drag.desired);
      if(!target||target===drag.target)return;
      drag.target=target;drag.groupPreview=groupPreview(target,drag.legs);
      marker.style.setProperty('--strike-x',positionPct(target.strike,domain)+'%');
      marker.querySelector('[data-group-value]').textContent=shortPrice.format(target.strike);
      drag.groupPreview.forEach((leg,i)=>{
        const chip=$('ruler').querySelector('[data-strike-leg="'+i+'"]');
        if(chip){chip.parentElement.style.setProperty('--strike-x',positionPct(Number(leg.strike),domain)+'%');chip.children[1].textContent=strikeLabel(leg);}
      });
      refreshMarks();return;
    }
    const along=docked?dy:dx, across=docked?dx:dy;
    if (!drag.intent && Math.max(Math.abs(dx),Math.abs(dy)) >= 8) {
      clearTimeout(drag.hold);
      drag.intent = Math.abs(across)>Math.abs(along)*1.35 ? 'remove' : 'strike';
    }
    if (drag.intent==='remove') {
      const direction=leg.side==='buy'?-1:1;
      const outward=direction*across;
      const shift=Math.max(0,outward)*direction;
      marker.classList.toggle('is-swiping',outward>0);
      marker.style.translate = docked?shift+'px 0px':'0px '+shift+'px';
      marker.style.opacity = String(Math.max(0.2,1-Math.max(0,outward)/120));
      return;
    }
    if (!drag.intent) return;
    const movement=docked?-dy:dx;
    if (!drag.preview && Math.abs(movement)<3) return;
    drag.desired=clamp(Number(leg.strike)+movement/Math.max(1,width*.86)*(domain.high-domain.low),.01,1e6);
    const row=nearestStrike(targets,drag.desired);
    if (!row || row===drag.row) return;
    drag.row = row;
    drag.preview = changedLeg(leg,row);
    const x = positionPct(row.strike,domain);
    marker.parentElement.style.setProperty('--strike-x',x+'%');
    marker.children[0].textContent = (leg.side==='buy'?'B':'S')+' · ';
    marker.children[1].textContent = strikeLabel(drag.preview);
    refreshMarks();
  }
  function settleStrikeDrag(gesture) {
    const {kind,i,leg,domain,desired,anchor}=gesture;
    const grouped=kind==='group';
    const legs=grouped?state.legs:[leg];
    const prices=grouped?legs.map(item=>Number(item.strike)+desired-anchor):[desired];
    const edit=strikeGesture;
    const position=()=>JSON.stringify(state.legs.map(({symbol,strike,side,expiry,type,root,quantity})=>
      [symbol,strike,side,expiry,type,root,quantity]));
    const original=position();
    const apply=(loaded=false)=>{
      if(!active()||edit!==strikeGesture||original!==position())return;
      if(grouped){
        const target=nearestStrike(groupTargets(domain,anchor,desired),desired);
        if(target?.delta)followStrike(target.strike,domain);
        commitGroup(target);
        return;
      }
      const row=nearestStrike(targetsFor(leg,{low:Math.min(domain.low,desired),high:Math.max(domain.high,desired)}),desired);
      if(row){
        followStrike(row.strike,domain);
        commitStrike(i,row,false);
        if(loaded&&Number(leg.strike)===row.strike)setMessage('Already at the closest listed strike.');
      }else{
        setMessage('No listed strikes available for this leg in the loaded range.');
        renderRuler();
        refreshMarks();
      }
    };
    clearTimeout(rulerTimer);
    const range=loadRulerStrikes({low:Math.min(...prices),high:Math.max(...prices)},legs.filter(item=>item.symbol).map(item=>item.expiry));
    if(range){
      renderRuler();
      refreshMarks();
      setMessage('Loading more listed strikes…');
      void range.then(loaded=>{
        if(loaded)apply(true);
      });
    }else apply();
  }
  function endDrag(event) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const gesture=drag;
    const {kind,i,intent,leg,startX,startY,desired}=gesture;
    endGesture();
    if(kind==='pan'){
      if(event.type==='pointercancel'){
        rulerView.center=gesture.previousCenter;
        rulerView.baseSpan=gesture.previousSpan;
      }else if(gesture.moved)queueRulerStrikes();
      renderRuler();
      return;
    }
    if(event.type==='pointerup'&&intent==='remove'){
      const dx=event.clientX-startX,dy=event.clientY-startY;
      const across=docked?dx:dy,along=docked?dy:dx;
      const outward=leg.side==='buy'?-across:across;
      if(outward>40&&outward>Math.abs(along)*1.35)return removeLeg(i);
    }
    if(event.type==='pointerup'&&Number.isFinite(desired))return settleStrikeDrag(gesture);
    renderRuler();
    refreshMarks();
  }
  function keyboardStrike(event) {
    if(event.target.matches('[data-strike-pan]')&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
      event.preventDefault();
      const domain=rulerDomain(),{low,high}=domain;
      lockRulerScale(domain);
      const direction=['ArrowLeft','ArrowDown'].includes(event.key)?-1:1;
      rulerView.center=clamp((low+high)/2+direction*(high-low)/5,.01,1e6);
      renderRuler();
      $('ruler').querySelector('[data-strike-pan]').focus({preventScroll:true});
      queueRulerStrikes();
      return;
    }
    if(event.target.closest('[data-shift-group]')&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
      event.preventDefault();const domain=rulerDomain(),anchor=strategyAnchor(),targets=groupTargets(domain,anchor);
      const lower=['ArrowLeft','ArrowDown'].includes(event.key);
      const row=lower?targets.findLast(t=>t.strike<anchor):targets.find(t=>t.strike>anchor);
      if(row){followStrike(row.strike,domain);commitGroup(row,true);}else setMessage('No further shared strike shift available in the loaded chain.');
      return;
    }
    const marker = event.target.closest('[data-strike-leg]');
    if (!marker || !(docked?['ArrowDown','ArrowUp']:['ArrowLeft','ArrowRight']).includes(event.key)) return;
    event.preventDefault();
    const i = Number(marker.dataset.strikeLeg), leg = state.legs[i];
    const domain=rulerDomain(),targets=targetsFor(leg,domain);
    const row = ['ArrowLeft','ArrowDown'].includes(event.key) ? targets.findLast(row=>row.strike<Number(leg.strike)) :
      targets.find(row=>row.strike>Number(leg.strike));
    if(row){followStrike(row.strike,domain);commitStrike(i,row,true);}
  }

  function verticalRoot() {
    return index(state.symbol)&&chain.some(row=>row.root==='SPXW')?'SPXW':
      chain.find(row=>row.expiry===state.expiry)?.root||state.symbol;
  }
  function verticalRows() {
    const rootSymbol=verticalRoot();
    return chain.filter(row=>row.expiry===state.expiry&&row.type===state.vertical.type&&
      row.root===rootSymbol&&row.symbol)
      .sort((a,b)=>a.strike-b.strike);
  }
  function verticalRow(strike) {
    return chain.find(row=>row.expiry===state.expiry&&row.type===state.vertical.type&&
      row.root===verticalRoot()&&row.symbol&&Number(row.strike)===Number(strike))||null;
  }
  function verticalDefaults(rows) {
    const strikes=[...new Set(rows.map(row=>Number(row.strike)))].sort((a,b)=>a-b);
    state.vertical.manualEntry1=state.vertical.manualEntry2=false;
    if(strikes.length<2){state.vertical.strike1='';state.vertical.strike2='';return;}
    const spot=numeric(state.price);
    let lowIndex=0,highIndex=1;
    if(spot>0){
      const below=strikes.findLastIndex(value=>value<=spot);
      const above=strikes.findIndex(value=>value>=spot);
      if(below<0){lowIndex=0;highIndex=1;}
      else if(above<0){lowIndex=strikes.length-2;highIndex=strikes.length-1;}
      else if(below===above){
        if(state.vertical.type==='call'){
          lowIndex=below;highIndex=Math.min(strikes.length-1,below+1);
          if(lowIndex===highIndex)lowIndex=Math.max(0,highIndex-1);
        }else{
          highIndex=above;lowIndex=Math.max(0,above-1);
          if(lowIndex===highIndex)highIndex=Math.min(strikes.length-1,lowIndex+1);
        }
      }else{lowIndex=below;highIndex=above;}
    }
    const low=strikes[lowIndex],high=strikes[highIndex];
    state.vertical.strike1=String(state.vertical.type==='call'?low:high);
    state.vertical.strike2=String(state.vertical.type==='call'?high:low);
    state.vertical.entry1='';state.vertical.entry2='';
  }
  function verticalEntry(row,side){
    return String(automaticPrice({quote:row?.quote,side}));
  }
  function verticalOptions(rows,selected,exclude) {
    const choices=rows.filter(row=>Number(row.strike)!==Number(exclude));
    return choices.length?choices.map(row=>{
      const quote=validBook(row.quote);
      return option(String(row.strike),dollars(row.strike)+' · '+
        (quote?dollars(quote.bid)+' / '+dollars(quote.ask):quoteUnavailable),
        Number(row.strike)===Number(selected));
    }).join(''):option('','No other listed strike');
  }
  function verticalQuoteLabel(row,side) {
    const quote=quotePrice(row?.quote,side);
    return quote?OPTION_QUOTE_METHODS[state.quoteMethod]+' '+dollars(quote.price)+' · '+usTime(quote.time):quoteUnavailable;
  }
  function renderVerticalSummary() {
    const summary=$('vertical-summary'),status=$('vertical-status');
    if(!summary||!status)return;
    const rows=[verticalRow(state.vertical.strike1),verticalRow(state.vertical.strike2)];
    const quantity=numeric(state.vertical.quantity),entries=[numeric(state.vertical.entry1),numeric(state.vertical.entry2)];
    if(!rows.every((row,i)=>quotePrice(row?.quote,state.vertical['side'+(i+1)]))){
      summary.innerHTML='';
      status.textContent='Load option prices for at least two strikes at the selected expiration.';
      return;
    }
    if(!Number.isInteger(quantity)||quantity<1||quantity>10000){
      summary.innerHTML='';status.textContent='Enter a whole-number quantity from 1 to 10,000.';return;
    }
    const legs=rows.map((row,i)=>({...marketLeg(row,state.vertical['side'+(i+1)],quantity),
      quantity,entry:entries[i],expiry:state.expiry,manualEntry:state.vertical['manualEntry'+(i+1)]}));
    const metrics=verticalSpreadMetrics(legs,numeric(state.fee),Date.now(),state.quoteMethod);
    if(!metrics.valid){summary.innerHTML='';status.textContent=metrics.reason;return;}
    const entry=metrics.netEntry>1e-8?dollars(metrics.netEntry)+' debit':
      metrics.netEntry< -1e-8?dollars(-metrics.netEntry)+' credit':'$0.00 net entry';
    const roots=metrics.breakevens.map(dollars).join(', ')||'None';
    const riskReward=metrics.riskReward==null?'—':num(metrics.riskReward,2)+' : 1';
    const rowsToShow=[['Net entry incl. fees',entry],['Max profit',dollars(metrics.maxProfit)],
      ['Max loss',dollars(metrics.maxLoss)],['Breakeven',roots],['Risk / reward',riskReward]];
    summary.innerHTML=rowsToShow.map(([label,value])=>
      '<div><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></div>').join('');
    const expected=state.vertical.structure,actual=metrics.entryType;
    status.textContent=(actual===expected?'Valid '+expected:'Selected legs produce a '+actual+', not the chosen '+expected)+
      ' · '+OPTION_QUOTE_METHODS[state.quoteMethod]+' prices as of '+usTime(metrics.quoteTime)+
      ' · expiration risk includes entry fees.';
  }
  function renderVertical() {
    const expiryControl=v('expiry');
    if(!expiryControl)return;
    expiryControl.innerHTML=expirations.length?expirations.map(date=>option(date,date,date===state.expiry)).join(''):
      option('','No expirations loaded');
    expiryControl.value=state.expiry||'';
    if(state.vertical.expiry!==state.expiry){
      state.vertical.expiry=state.expiry;
      state.vertical.strike1='';state.vertical.strike2='';
      state.vertical.manualEntry1=state.vertical.manualEntry2=false;
    }
    const rows=verticalRows();
    if(rows.length&&(!chain.some(row=>row.expiry===state.expiry&&row.type===state.vertical.type&&
      Number(row.strike)===Number(state.vertical.strike1))||
      !chain.some(row=>row.expiry===state.expiry&&row.type===state.vertical.type&&
      Number(row.strike)===Number(state.vertical.strike2))||
      Number(state.vertical.strike1)===Number(state.vertical.strike2)))verticalDefaults(rows);
    const first=verticalRow(state.vertical.strike1),second=verticalRow(state.vertical.strike2);
    if(!state.vertical.manualEntry1)state.vertical.entry1=verticalEntry(first,state.vertical.side1);
    if(!state.vertical.manualEntry2)state.vertical.entry2=verticalEntry(second,state.vertical.side2);
    v('type').value=state.vertical.type;
    v('structure').value=state.vertical.structure;
    v('side1').value=state.vertical.side1;
    v('side2').value=state.vertical.side2;
    v('strike1').innerHTML=verticalOptions(rows,state.vertical.strike1,state.vertical.strike2);
    v('strike2').innerHTML=verticalOptions(rows,state.vertical.strike2,state.vertical.strike1);
    v('strike1').value=state.vertical.strike1;
    v('strike2').value=state.vertical.strike2;
    v('entry1').value=state.vertical.entry1;
    v('entry2').value=state.vertical.entry2;
    v('quantity').value=state.vertical.quantity;
    v('quote1').textContent=verticalQuoteLabel(first,state.vertical.side1);
    v('quote2').textContent=verticalQuoteLabel(second,state.vertical.side2);
    renderVerticalSummary();
  }
  function resetVerticalTemplate() {
    state.vertical.side1=state.vertical.structure==='debit'?'buy':'sell';
    state.vertical.side2=state.vertical.structure==='debit'?'sell':'buy';
  }
  function applyVerticalSpread() {
    const rows=[verticalRow(state.vertical.strike1),verticalRow(state.vertical.strike2)];
    const quantity=numeric(state.vertical.quantity),entries=[numeric(state.vertical.entry1),numeric(state.vertical.entry2)];
    if(!rows.every((row,i)=>quotePrice(row?.quote,state.vertical['side'+(i+1)])))return setMessage('Choose two strikes with option prices from the selected expiration.');
    if(!Number.isInteger(quantity)||quantity<1||quantity>10000)
      return setMessage('Enter a whole-number quantity from 1 to 10,000.');
    if(entries.some(value=>value==null||value<0||value>1e6))
      return setMessage('Enter a valid premium for each vertical leg.');
    const legs=rows.map((row,i)=>({...marketLeg(row,state.vertical['side'+(i+1)],quantity),
      quantity,entry:entries[i],expiry:state.expiry,manualEntry:state.vertical['manualEntry'+(i+1)],
      awaitingEntry:false,entryMethod:state.vertical['manualEntry'+(i+1)]?null:state.quoteMethod}));
    const metrics=verticalSpreadMetrics(legs,numeric(state.fee),Date.now(),state.quoteMethod);
    if(!metrics.valid)return setMessage(metrics.reason);
    groupAnchor=null;state.legs=legs;state.package='';$('package').value='';
    updatePositions();$('positions').open=true;
    setMessage('Applied '+(state.vertical.type==='call'?'call':'put')+' '+metrics.entryType+
      ' vertical · '+feedName+' quotes · Chart Lab P&L now uses these two selected legs.');
  }
  function renderChain() {
    const body = $('chain');
    body.innerHTML = chain.length ? chain.map((row,i) => {
      const q = validBook(row.quote);
      const last=optionQuotePrice(row.quote,'last','buy');
      const wide = q?.ask > 0 && (q.bid === 0 || (q.ask-q.bid)/q.ask >= .25);
      return '<tr><td>'+esc(row.type==='call'?'Call':'Put')+'</td><td>'+dollars(row.strike)+
        '<small>'+esc(expiryLabel(row))+'</small></td><td>'+dollars(q?.bid)+' / '+dollars(q?.ask)+
        (wide?'<small class="options-wide">Wide spread</small>':'')+'</td><td>'+esc(quoteTimestamp(q))+'</td>'+
        '<td>'+(last?dollars(last.price)+'<small>'+esc(usTime(last.time))+'</small>':'—')+'</td>'+
        '<td>'+pct(q?.iv)+'</td><td>'+num(row.openInterest,0)+(row.openInterestDate?'<small>'+esc(row.openInterestDate)+'</small>':'')+
        '</td><td><button type="button" class="btn small" data-chain="'+i+'" data-side="buy">Buy</button> '+
        '<button type="button" class="btn small" data-chain="'+i+'" data-side="sell">Sell</button></td></tr>';
    }).join('') : '<tr><td colspan="8" class="muted">No chain loaded.</td></tr>';
    renderVertical();
  }
  function addLeg(leg) {
    if (state.legs.length >= MAX_LEGS) return setMessage(maxLegMessage);
    state.legs.push(leg);
    updatePositions();
  }
  function manualLeg({side='buy',type='call',strike,expiry=newLegExpiry(),quantity=1} = {}) {
    return {side,type,strike:strike ?? numeric(state.price) ?? '',expiry,quantity,entry:'',
      root:index(state.symbol)? state.symbol : '',multiplier:100};
  }
  function marketLeg(row,side,quantity=1) {
    const leg={...row,side,quantity,quote:usableOptionSnapshot(row.quote)};
    setAutomaticEntry(leg);
    return leg;
  }
  function renderLegs() {
    const val = (leg,key) => esc(leg[key]);
    const field = (i,key,html) => html.replace(' data-field', ' data-field="'+key+'" data-leg="'+i+'" aria-label="Leg '+(i+1)+' '+key+'"');
    $('legs').innerHTML = state.legs.length ? state.legs.map((leg,i) => '<tr>'+
      '<td>'+field(i,'side','<select data-field>'+option('buy','Buy',leg.side==='buy')+option('sell','Sell',leg.side==='sell')+'</select>')+'</td>'+
      '<td>'+field(i,'type','<select data-field>'+option('call','Call',leg.type==='call')+option('put','Put',leg.type==='put')+'</select>')+'</td>'+
      '<td>'+field(i,'strike','<input data-field type="number" min="0.01" max="1000000" step="any" value="'+val(leg,'strike')+'">')+'</td>'+
      '<td>'+field(i,'expiry','<input data-field type="date" value="'+val(leg,'expiry')+'">')+
      (state.symbol==='SPX'?field(i,'root','<select data-field>'+option('SPX','SPX AM',leg.root==='SPX')+option('SPXW','SPXW PM',leg.root==='SPXW')+'</select>'):'')+'</td>'+
      '<td>'+field(i,'quantity','<input data-field type="number" min="1" max="10000" step="1" value="'+val(leg,'quantity')+'">')+'</td>'+
      '<td>'+field(i,'entry','<input data-field type="number" min="0" max="1000000" step="any" value="'+val(leg,'entry')+'">')+'</td>'+
      '<td data-quote-row="'+i+'">'+quoteCells(leg)+'</td>'+
      '<td><button type="button" class="btn small" data-remove="'+i+'" aria-label="Remove leg '+(i+1)+'">Remove</button></td></tr>').join('') :
      '<tr><td colspan="8" class="muted">Add a manual leg, choose a preset, or select a contract from the chain.</td></tr>';
  }
  const favoriteKey=()=>JSON.stringify([state.symbol,state.legs.map(leg=>
    [leg.side,leg.type,Number(leg.strike),leg.expiry,Number(leg.quantity),leg.root||''])]);
  function currentFavorite(){
    const key=favoriteKey();
    return favorites.find(item=>item.key===key||(item.id===loadedFavorite?.id&&loadedFavorite.key===key));
  }
  function renderFavorites(){
    const select=$('favorite'),star=$('favorite-toggle');
    const list=favorites.map(item=>item.id).join(',');
    const favorite=currentFavorite();
    if(select.dataset.list!==list){
      select.dataset.list=list;
      select.innerHTML=option('','Starred trade presets')+favorites.map(item=>option(item.id,item.name)).join('');
    }
    select.disabled=!favorites.length;
    select.value=favorite?.id||'';
    star.disabled=!state.legs.length;
    star.textContent=favorite?'★':'☆';
    star.setAttribute('aria-label',favorite?'Unstar this trade':'Star this trade');
    star.setAttribute('aria-pressed',String(Boolean(favorite)));
    star.title=star.getAttribute('aria-label');
  }
  function toggleFavorite(){
    const favorite=currentFavorite();
    if(favorite)favorites=favorites.filter(item=>item!==favorite);
    else {
      const template=favoriteTrade(state.legs,numeric(state.price),localDate(),validBook);
      if(!template)return setMessage('Set an underlying price and valid strikes, quantities and expirations before starring a trade.');
      const name=(state.symbol+' · '+state.legs.map(leg=>(leg.side==='buy'?'B ':'S ')+strikeLabel(leg)+
        ' '+leg.expiry.slice(5)).join(' / ')).slice(0,115);
      favorites.push({id:crypto.randomUUID(),name,key:favoriteKey(),template});
    }
    renderFavorites();
    try{
      localStorage.setItem(FAVORITES_KEY,JSON.stringify(favorites));
      setMessage(favorite?'Trade removed from starred presets.':'Trade starred in this browser.');
    }catch{
      setMessage('This browser could not save starred presets after reload.');
    }
  }
  async function applyFavorite(id){
    const favorite=favorites.find(item=>item.id===id);
    if(!favorite)return;
    const spot=numeric(state.price);
    if(!(spot>0))return setMessage('Set an underlying reference price to load a starred trade.');
    cancel();
    cancelQuotes();
    rollFrom=expiryMoveFrom=null;
    const {template}=favorite,current=generation,originalKey=favoriteKey(),today=localDate();
    let legs,date,matched=0,chosenChains;
    if(!ownerToken){
      legs=template.map(leg=>manualLeg({...leg,
        strike:Math.max(.01,Number((leg.ratio*spot).toFixed(2))),expiry:manualExpiry(leg.days)}));
      date=legs.map(leg=>leg.expiry).sort()[0];
    }else{
      const dates=favoriteExpirations(template,expirations,today);
      if(!dates){
        renderFavorites();
        queueQuotes();
        return setMessage('Load enough listed expirations for this starred trade first.');
      }
      pending=new AbortController();
      const {signal}=pending;
      setMessage('Matching starred trade to listed contracts…');
      try{
        chosenChains=new Map(await Promise.all([...dates].map(async ([days,expiry])=>[expiry,
          await loadChain(expiry,signal,template.filter(leg=>leg.days===days).map(leg=>leg.ratio*spot))])));
        if(current!==generation||!active()||originalKey!==favoriteKey()||spot!==numeric(state.price))return;
        const matches=matchFavoriteLegs(template,dates,chosenChains,spot,validBook);
        if(!matches){renderFavorites();return setMessage('No listed setup preserves these strike relationships.');}
        legs=matches.map(({row},i)=>marketLeg(row,template[i].side,template[i].quantity));
        date=legs.map(leg=>leg.expiry).sort()[0];
        matched=matches.filter(match=>match.matched).length;
      }catch(error){
        if(current===generation&&error.name!=='AbortError'){
          renderFavorites();
          setMessage('Could not load the starred trade. '+error.message);
        }
        return;
      }finally{
        endRequest(current);
        if(current===generation)queueQuotes();
      }
    }
    if(chosenChains){
      for(const [expiry,rows] of chosenChains)cacheChain(expiry,rows);
      chain=chosenChains.get(date);
    }
    state.legs=legs;
    state.expiry=date;
    groupAnchor=null;
    resetRuler();
    clearPackage();
    loadedFavorite={id,key:favoriteKey()};
    renderExpiry();
    renderChain();
    updatePositions();
    setMessage(!ownerToken?'Starred trade loaded at similar strikes. Enter your premiums.':
      (matched?'Matched '+matched+' of '+legs.length+' legs by nearest delta.':'Matched by relative strike.')+
      (matched&&matched!==legs.length?' Other legs matched by relative strike.':'')+
      (legs.some(leg=>!quotePrice(leg.quote,leg.side))?' Some contracts have no price for the selected quote method.':''));
  }

  async function applyPreset() {
    const definition = PRESETS[state.preset];
    if (!definition) return;
    const spot = numeric(state.price);
    if (!(spot > 0 && spot <= 1e6)) return setMessage('Enter the underlying reference price before applying a preset.');
    cancel();
    rollFrom=expiryMoveFrom=null;
    const first = state.expiry || manualExpiry(30);
    const second = expirations.find(date => date > first) || localDate(Date.parse(first+'T16:00:00Z')+DAY*30);
    let farChain = [];
    if (chain.length && definition.some(leg => leg[4]) && expirations.includes(second)) {
      const current = generation;
      pending = new AbortController();
      try { farChain = await loadChain(second,pending.signal); if (current === generation) cacheChain(second,farChain); }
      catch (error) { if (current === generation) setMessage(error.message); }
      finally { endRequest(current); }
      if (current !== generation) return;
    }
    const requiredOffsets = definition.map(leg => leg[2]);
    const candidates = chain.filter(row => !index(state.symbol) || row.root === state.symbol ||
      (state.symbol === 'SPX' && row.root === 'SPXW'));
    const group = candidates.some(row => row.root === 'SPXW') ?
      candidates.filter(row => row.root === 'SPXW') : candidates;
    const strikes = [...new Set(group.map(row => row.strike))].sort((a,b) => a-b);
    const minAtm = Math.max(0,-Math.min(...requiredOffsets));
    const maxAtm = Math.min(strikes.length-1,strikes.length-1-Math.max(...requiredOffsets));
    const plausible = strikes.map((value,i) => ({value,i})).slice(minAtm,maxAtm+1).sort((a,b) =>
      Math.abs(a.value-spot)-Math.abs(b.value-spot));
    const step = Math.max(0.05,Math.round(spot*0.025*20)/20);
    const middle = plausible.find(({i}) => definition.every(([,type,offset,,later]) =>
      (later ? farChain : group).some(row => row.strike===strikes[i+offset] && row.type===type &&
        (!group[0] || row.root === group[0].root))));
    groupAnchor=null;
    state.legs = definition.map(([side,type,offset,quantity=1,later]) => {
      if (middle) {
        const row = (later ? farChain : group).find(row => row.strike===strikes[middle.i+offset] &&
          row.type===type && row.root===group[0].root);
        return marketLeg(row,side,quantity);
      }
      return manualLeg({side,type,strike:Number(Math.max(.01,spot+offset*step).toFixed(2)),expiry:later?second:first,quantity});
    });
    setMessage(middle ? 'Preset applied using listed strikes. Entry premiums fill automatically.' :
      'Manual preset applied. Enter the leg premiums or a net package price.');
    state.package = $('package').value = '';
    updatePositions();
  }

  function refreshMarks() {
    if (!active()) return;
    publishChartPositions();
    const fee = numeric(state.fee);
    const validFee = fee >= 0 && fee != null && fee <= 10000;
    const legs = state.legs.map((position,i) => {
      const leg = drag?.groupPreview?.[i] ?? (drag?.i === i && drag.preview ? drag.preview : position);
      return {...leg,strike:numeric(leg.strike),quantity:numeric(leg.quantity),entry:numeric(leg.entry),
        quote:usableOptionSnapshot(leg.quote),expiresAt:expirationTime(leg)};
    });
    const price = numeric(state.price);
    const methods=Object.entries(OPTION_QUOTE_METHODS);
    const estimates=validFee&&legs.length&&legs.every(leg=>Number.isInteger(leg.quantity)&&leg.quantity>0)?
      Object.fromEntries(methods.map(([method])=>{
        const priced=legs.map(leg=>({...leg,entry:automaticPrice(leg,method)}));
        if(priced.some(leg=>leg.entry===''))return [method,null];
        const issue=verticalQuoteIssue(priced,initialDebit(priced),method);
        return [method,{debit:initialDebit(priced,fee),issue}];
      })):null;
    const estimateAvailable=estimates&&Object.values(estimates).some(value=>value!=null);
    const selectedEstimate=estimates?.[state.quoteMethod];
    $('estimates').innerHTML=(estimateAvailable?methods.map(([method,label])=>
      '<span>'+label+' entry <strong>'+esc(estimates[method]?.issue?'Outside spread bounds':premium(estimates[method]?.debit))+
      '</strong></span>').join(''):'')+
      (selectedEstimate&&!selectedEstimate.issue?
        '<button type="button" class="btn small" data-ob="use-pricing">Replace entries with '+OPTION_QUOTE_METHODS[state.quoteMethod]+'</button>':
        '<span>'+esc(selectedEstimate?.issue||(state.quoteMethod==='last'?'Last trade prices are required for every leg to show the Last entry price.':
          'Bid and ask quotes are required for every leg to show package prices.'))+'</span>');
    const showEmpty = text => {
      $('metrics').innerHTML = '';
      $('greeks').textContent = '';
      const payoffGreeks = $('payoff-greeks');
      if (payoffGreeks) payoffGreeks.textContent = '';
      $('plot').hidden = false;
      $('plot').textContent = text;
      $('grid').innerHTML = '';
      $('range').hidden = true;
      $('scenario-time').disabled=true;
      $('scenario-time').removeAttribute('aria-valuetext');
      $('date-output').textContent='';
    };
    if (!legs.length) return showEmpty('Add legs to see your strategy payoff.');
    if (legs.some(leg => !(leg.strike > 0 && leg.strike <= 1e6) ||
      !Number.isInteger(leg.quantity) || leg.quantity < 1 || leg.quantity > 10000 || !Number.isFinite(leg.expiresAt)))
      return showEmpty('Enter a valid strike, expiration, and quantity for every leg.');
    if (!validFee) return showEmpty('Enter a valid fee per contract.');
    const entryPackage = (drag?.preview?.symbol && drag.preview !== drag.leg)||(drag?.target?.delta&&state.legs.some(leg=>leg.symbol)) ? '' : state.package;
    const pkg = numeric(entryPackage);
    if (entryPackage !== '' && (pkg == null || Math.abs(pkg)>1e9)) return showEmpty('Enter a valid signed package price.');
    if(pkg==null){
      const invalid=legs.filter(leg=>leg.entry==null||leg.entry<0||leg.entry>1e6);
      if(invalid.length)return showEmpty(invalid.every(leg=>leg.awaitingEntry&&!leg.manualEntry)?
        AWAITING_OPTION_ENTRY:'Enter the premium for each manual leg or a signed package price.');
      const issue=verticalEntryQuoteIssue(legs,initialDebit(legs));
      if(issue)return showEmpty(issue);
    }
    const debit = pkg == null ? initialDebit(legs,fee) : pkg + legs.reduce((sum,leg) => sum+fee*leg.quantity,0);
    const now = Date.now();
    const {expiry,single,start,at,validModel,model} = optionsScenarioDate(legs,scenarioInputs(),now);
    const shift = numeric(state.shift);
    const stats = single ? expiryStats(legs,debit) : null;
    const box = boxRate(legs,debit,now,expiry);
    const allowFuture = validModel && at !== expiry;
    const metrics = [['Net entry incl. fees',premium(debit)],
      ['Max profit',stats ? dollars(stats.high) : 'Model-dependent'],
      ['Max loss',stats ? dollars(stats.low === -Infinity ? -Infinity : Math.max(0,-stats.low)) : 'Model-dependent'],
      ['Breakevens',stats ? [...stats.roots.map(dollars),...stats.flat.map(([a,b]) =>
        dollars(a)+(b===Infinity?'+':'–'+dollars(b)))].join(', ') || 'None' : 'Model-dependent']];
    if (box) {
      metrics.push(['Settlement cash flow',dollars(box.payout)],['Days to settlement',num(Math.max(0,box.days),1)],
        [box.payout > 0 ? 'Annualized lending yield' : 'Annualized borrowing cost',pct(box.annualized)]);
      if (estimates?.mid&&!estimates.mid.issue)
        metrics.push(['Annualized at quote midpoint',pct(boxRate(legs,estimates.mid.debit,now,expiry)?.annualized)]);
    }
    $('metrics').innerHTML = metrics.map(([label,value]) => '<div><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></div>').join('');
    const scenarioSlider=$('scenario-time'),dateOutput=$('date-output');
    scenarioSlider.disabled=!validModel||expiry<=now;
    if (!validModel && !single) {
      dateOutput.textContent='Unavailable';
      scenarioSlider.removeAttribute('aria-valuetext');
      $('plot').hidden = false;
      $('plot').textContent = 'Enter valid IV, rate, and dividend inputs for mixed expirations.';
      $('range').hidden = true;
      $('grid').innerHTML = '';
      return;
    }
    const strikes = legs.map(leg => leg.strike);
    const center = price > 0 && price <= 1e6 ? price : (Math.min(...strikes)+Math.max(...strikes))/2;
    const span = Math.max(center * state.chartRange / 100, .01);
    const low = Math.max(0,center-span);
    const high = center+span;
    const focus = low + (high-low)*state.focus/100;
    const terminal = x => single ? expiryPnl(legs,x,debit) : scenarioPnl(legs,x,expiry,debit,model);
    const pnlAt = (x,when) => when===expiry ? terminal(x) : scenarioPnl(legs,x,when,debit,model);
    const prices = [...new Set([...Array.from({length:81},(_,i) => low+(high-low)*i/80),...strikes.filter(strike => strike>low && strike<high)])].sort((a,b)=>a-b);
    const points = prices.map(x => ({x,end:terminal(x),at:allowFuture ? pnlAt(x,at) : terminal(x)}));
    const pointAt = allowFuture ? pnlAt(focus,at) : terminal(focus);
    const width = clamp($('plot').clientWidth || root.clientWidth-28,280,1060);
    $('plot').innerHTML = graph({width,price,high,low,points,expiry:!allowFuture,pointAt,focus,roots:stats?.roots || [],
      marker:single?'Expiration payoff':'First expiry model'});
    $('range').hidden = false;
    const shownDate=usTime(validModel?at:expiry);
    $('scenario-end').textContent=single?'Expiry':'First expiry';
    dateOutput.textContent=shownDate+(!validModel?' · Fix pricing assumptions to model earlier dates':'');
    scenarioSlider.setAttribute('aria-valuetext',shownDate);
    $('price-output').textContent = dollars(focus)+' underlying · '+dollars(pointAt)+' P&L';
    $('range-output').textContent = '±'+state.chartRange+'%';
    $('iv-output').textContent = (shift > 0 ? '+' : '')+num(shift,0)+' pp';
    $('plot').hidden = state.view === 'table';
    $('grid').hidden = state.view !== 'table';
    const datesGrid = validModel ? [...new Set([start,Math.round((expiry+start)/2),expiry])] : [expiry];
    const gridPrices = Array.from({length:9},(_,i) => high-(high-low)*i/8);
    $('grid').innerHTML = '<table class="data-table"><caption>Scenario P&L in dollars</caption><thead><tr><th>Underlying</th>'+
      datesGrid.map(time=>'<th>'+esc(usTime(time))+'</th>').join('')+'</tr></thead><tbody>'+
      gridPrices.map(x=>'<tr><th>'+dollars(x)+'</th>'+datesGrid.map(time=>{
        const pnl = pnlAt(x,time);
        return '<td class="'+(pnl>=0?'positive':'negative')+'">'+dollars(pnl)+'</td>';
      }).join('')+'</tr>').join('')+'</tbody></table>';
    const totals = netGreeks(legs);
    const greekText = totals.liveLegs ? 'Indicative Greeks · '+FIELDS.map(key =>
      key.charAt(0).toUpperCase()+key.slice(1)+' '+num(totals[key])).join(' · ') :
      'Indicative Greeks unavailable.';
    $('greeks').textContent = legs.length ? greekText : '';
    const payoffGreeks = $('payoff-greeks');
    if (payoffGreeks) payoffGreeks.textContent = legs.length ? greekText : '';
  }

  function action(event) {
    const button = event.target.closest('button');
    if (!button) return;
    const flip = event.target.closest('[data-flip]');
    if (flip) return flipLeg(Number(flip.dataset.flip));
    const {ob,remove,chain:chainIndex,side,expiryDay,scenarioView,quickType} = button.dataset;
    if(button.dataset.strikeLeg!==undefined && event.detail===0)return openLegEditor(Number(button.dataset.strikeLeg));
    if(ob==='close-leg-edit')return $('leg-editor').close();
    if(ob==='remove-edited-leg'&&legEditor){
      const {index,leg}=legEditor;
      $('leg-editor').close();
      if(state.legs[index]===leg)removeLeg(index);
      return;
    }
    if(button.dataset.verticalAction==='apply')applyVerticalSpread();
    if(button.dataset.verticalAction==='use-pricing'){
      const first=verticalRow(state.vertical.strike1),second=verticalRow(state.vertical.strike2);
      state.vertical.manualEntry1=state.vertical.manualEntry2=false;
      state.vertical.entry1=verticalEntry(first,state.vertical.side1);state.vertical.entry2=verticalEntry(second,state.vertical.side2);
      v('entry1').value=state.vertical.entry1;v('entry2').value=state.vertical.entry2;
      renderVerticalSummary();
    }
    if(button.dataset.verticalAction==='refresh')void refreshChain({discover:!expirations.length});
    if (expiryDay) selectExpiry(expiryDay,{moveGroup:true});
    if (scenarioView) {
      state.view = scenarioView;
      for (const control of root.querySelectorAll('[data-scenario-view]'))
        control.setAttribute('aria-pressed',String(control.dataset.scenarioView === scenarioView));
      refreshMarks();
    }
    if (quickType) {
      const spot = numeric(state.price);
      // The highlighted date can be a pending or unsuccessful roll.
      const expiry=newLegExpiry();
      const row=spot>0&&nearestStrike(contractsFor({expiry}).filter(row=>row.type===quickType&&row.expiry===expiry),spot);
      const side = button.dataset.quickSide === 'sell' ? 'sell' : 'buy';
      addLeg(row ? marketLeg(row,side) : {...manualLeg({side,type:quickType,expiry}),
        resolveQuote:Boolean(ownerToken&&spot>0),awaitingEntry:true});
    }
    if(ob==='ruler-reset'){resetRuler();renderRuler();return;}
    if(ob==='favorite-toggle'){toggleFavorite();return;}
    if (ob==='manual') addLeg(manualLeg());
    if (ob==='preset-apply') void applyPreset();
    if (ob==='refresh-chain') void refreshChain({discover:!expirations.length});
    if (ob==='refresh-legs') void poll(true);
    if(ob==='use-pricing'){
      if(state.legs.some(leg=>!quotePrice(leg.quote,leg.side)))return;
      state.legs.forEach((leg,i)=>{
        leg.manualEntry=false;
        setAutomaticEntry(leg,i);
      });
      clearPackage();
      updatePositions();
    }
    if (ob==='clear') {
      groupAnchor=null;
      state.legs = [];
      state.package = $('package').value = '';
      updatePositions();
    }
    if (remove !== undefined) removeLeg(Number(remove));
    const contract=chain[chainIndex],expiry=tradeExpiry();
    if(contract){
      if(expiry&&contract.expiry!==expiry)return setMessage(
        'The trade still uses '+expiryFormat.format(new Date(expiry+'T00:00Z'))+
        '. Choose that expiration to add a leg, or edit an individual leg to split dates.');
      addLeg(marketLeg(contract,side));
    }
  }
  function control(event) {
    const el = event.target;
    const {ob,field,leg:row} = el.dataset;
    if(ob==='strike-bar-mode'){
      if(!Object.hasOwn(strikeBarModes,el.value)||state.strikeBars===el.value)return;
      state.strikeBars=el.value;
      el.title=strikeBarDetails[el.value];
      renderStrikeBars(rulerDomain());
      return;
    }
    if(ob==='quote-method'){
      if(!Object.hasOwn(OPTION_QUOTE_METHODS,el.value)||state.quoteMethod===el.value)return;
      state.quoteMethod=el.value;
      try{localStorage.setItem(QUOTE_METHOD_KEY,el.value);}catch{}
      $('quote-method-description').textContent=quoteMethodDetails[el.value];
      state.legs.forEach((leg,i)=>{
        if(!leg.manualEntry&&(leg.symbol||leg.awaitingEntry))setAutomaticEntry(leg,i);
      });
      for(const {legs} of drafts.values())
        for(const leg of legs)
          if(!leg.manualEntry&&(leg.symbol||leg.awaitingEntry))setAutomaticEntry(leg);
      renderQuoteViews();
      queueQuotes();
      return;
    }
    if(ob==='strike-zoom'){
      const domain=rulerDomain();
      if(domain){
        lockRulerScale(domain);
        rulerView.center=(domain.low+domain.high)/2;
        rulerView.zoom=Number(el.value);
        renderRuler();
        queueRulerStrikes();
      }
      return;
    }
    if(ob==='favorite'&&event.type==='change'){
      void applyFavorite(el.value);
      return;
    }
    const verticalField=el.dataset.vertical;
    if(verticalField){
      const value=el.value;
      if(verticalField==='expiry'&&event.type==='change'){selectExpiry(value);return;}
      if(verticalField==='type'&&event.type==='change'){
        state.vertical.type=value;verticalDefaults(verticalRows());renderVertical();queueQuotes();return;
      }
      if(verticalField==='structure'&&event.type==='change'){
        state.vertical.structure=value;resetVerticalTemplate();renderVertical();return;
      }
      if(verticalField==='side1'||verticalField==='side2'){
        state.vertical[verticalField]=value;renderVertical();return;
      }
      if(verticalField==='strike1'||verticalField==='strike2'){
        state.vertical[verticalField]=value;
        const row=verticalRow(value),legNumber=verticalField.slice(-1);
        state.vertical['manualEntry'+legNumber]=false;
        const side=state.vertical['side'+legNumber];
        state.vertical['entry'+legNumber]=verticalEntry(row,side);
        v('entry'+legNumber).value=state.vertical['entry'+legNumber];
        v('quote'+legNumber).textContent=verticalQuoteLabel(row,side);
        renderVerticalSummary();queueQuotes();return;
      }
      if(verticalField==='entry1'||verticalField==='entry2'||verticalField==='quantity'){
        state.vertical[verticalField]=value;
        if(verticalField==='entry1'||verticalField==='entry2')state.vertical['manualEntry'+verticalField.slice(-1)]=true;
        renderVerticalSummary();return;
      }
    }
    if (field && state.legs[row]) {
      const leg = state.legs[row];
      const changesContract=['strike','type','expiry','root'].includes(field);
      if(changesContract&&ownerToken&&event.type!=='change')return;
      if(String(leg[field]??'')===el.value)return;
      if(changesContract&&(leg.symbol||leg.resolveQuote)) {
        leg.entry='';
        leg.awaitingEntry=true;
        leg.manualEntry=false;
        leg.entryMethod=null;
        $('legs').querySelector('[data-field="entry"][data-leg="'+row+'"]').value='';
        clearPackage();
      }
      leg[field]=el.value;
      if(changesContract) {
        leg.resolveQuote=Boolean(ownerToken);
        leg.symbol=null;
        leg.quote=null;
        $('legs').querySelector('[data-quote-row="'+row+'"]').textContent=ownerToken?'Looking up latest quote…':'—';
        queueQuotes();
      }
      if(field==='entry'){leg.awaitingEntry=false;leg.manualEntry=true;leg.entryMethod=null;}
      if(field==='side'&&state.quoteMethod==='market'&&leg.symbol&&!leg.manualEntry)setAutomaticEntry(leg,Number(row));
      renderRuler();
      refreshMarks();
      return;
    }
    if (ob==='symbol' && event.type==='change') {
      if(el.readOnly){el.value=state.symbol;return;}
      const next = el.value.toUpperCase().trim();
      el.value = next;
      if (next === state.symbol) return;
      if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(next)) {
        el.value = state.symbol;
        return setMessage('Enter a valid U.S. ticker.');
      }
      switchSymbol(next);
    }
    if ((ob==='expiry'||ob==='manual-expiry') && event.type==='change') selectExpiry(el.value,{moveGroup:ob==='manual-expiry'});
    if (['price','fee','package','width','iv','rate','dividend','shift','preset'].includes(ob) && state[ob] !== el.value) {
      state[ob] = el.value;
      if (ob==='price') {
        groupAnchor=null;
        resetRuler();
        $('spot-source').textContent = spotSource = 'Manual reference';
        renderRuler();
      }
      if (ob==='shift') $('scenario-iv').value = el.value;
      if(ob==='fee')renderVerticalSummary();
      if (ob!=='preset') refreshMarks();
    }
    if (ob==='chart-range' || ob==='scenario-iv') {
      if (ob==='chart-range') state.chartRange = Number(el.value);
      else state.shift = $('shift').value = el.value;
      refreshMarks();
    }
    if (ob==='scenario-price' || ob==='scenario-time') {
      const field=ob==='scenario-price'?'focus':'time',value=Number(el.value);
      if(state[field]===value)return;
      state[field]=value;
      refreshMarks();
    }
  }
  function mount(host, worker, chart) {
    if(chart)switchSymbol(chart.symbol,chart.price);
    docked = host.parentElement?.id==='chart-options-dock';
    root = host;
    host.dataset.worker = worker;
    root.innerHTML = '<header class="options-page-head"><div><h1>Options Builder</h1>'+
      '<p data-ob="status" role="status" class="options-status">'+esc(message)+'</p>'+
      '<p data-ob="quote-status" role="status" class="options-status" hidden></p></div>'+
      '<a class="btn" href="#options-positions">Positions <span data-ob="position-count">0</span></a></header>'+
      '<section class="panel options-workbench"><div class="panel-body">'+
      '<div class="options-fields options-toolbar"><label class="field options-ticker">Ticker<input data-ob="symbol" maxlength="10" value="'+esc(state.symbol)+'"></label>'+
      '<label class="field options-spot">Underlying reference price<input data-ob="price" type="number" min="0.01" step="any" value="'+esc(state.price)+'"><small data-ob="spot-source">'+esc(spotSource)+'</small></label>'+
      '<label class="field options-preset">Strategy preset<select data-ob="preset">'+option('','Choose a preset')+
      Object.keys(PRESETS).map(name=>option(name,name,state.preset===name)).join('')+'</select></label>'+
      '<button type="button" class="btn" data-ob="preset-apply">Apply preset</button></div>'+
      '<details class="options-dock-setup" data-ob="dock-setup"><summary>Ticker &amp; presets</summary></details>'+
      '<div class="options-expirations" data-ob="expirations"><div class="options-section-title"><h2>Expiration</h2><small data-ob="expiry-mode"></small></div><div class="options-date-strip" data-ob="expiry-strip" role="group" aria-label="Available expirations"></div></div>'+
      '<div class="options-quote-method"><label>Quote pricing <select data-ob="quote-method">'+
      Object.entries(OPTION_QUOTE_METHODS).map(([method,label])=>option(method,label,method===state.quoteMethod)).join('')+
      '</select></label><small data-ob="quote-method-description">'+esc(quoteMethodDetails[state.quoteMethod])+'</small></div>'+
      '<section class="panel options-vertical" aria-label="Vertical spread builder"><div class="panel-header"><div><h2>Vertical spread builder</h2><p class="section-note">Two listed legs · same expiration · equal contract quantity</p></div><button type="button" class="btn small" data-vertical-action="refresh">Refresh strikes</button></div>'+
      '<div class="panel-body"><div class="options-vertical-settings">'+
      '<label class="field">Expiration<select data-vertical="expiry" id="vertical-expiry" aria-label="Vertical expiration"></select></label>'+
      '<label class="field">Option type<select data-vertical="type" id="vertical-type" aria-label="Vertical option type">'+option('call','Call',true)+option('put','Put')+'</select></label>'+
      '<label class="field">Spread structure<select data-vertical="structure" id="vertical-structure" aria-label="Vertical spread structure">'+option('debit','Debit',true)+option('credit','Credit')+'</select></label>'+
      '<label class="field">Contracts per leg<input data-vertical="quantity" id="vertical-quantity" type="number" min="1" max="10000" step="1" value="1"></label></div>'+
      '<div class="options-vertical-legs">'+
      '<article class="options-vertical-leg"><header><h3>Leg 1</h3><span>First contract</span></header>'+
      '<label class="field">Action<select data-vertical="side1" id="vertical-side1" aria-label="First vertical contract action">'+option('buy','Buy',true)+option('sell','Sell')+'</select></label>'+
      '<label class="field">Strike<select data-vertical="strike1" id="vertical-strike1" aria-label="First vertical contract strike">'+option('','Load quotes')+'</select></label>'+
      '<label class="field">Entry premium per share<input data-vertical="entry1" id="vertical-entry1" type="number" min="0" max="1000000" step="any" aria-label="First vertical contract entry premium"></label>'+
      '<p class="options-vertical-quote" data-ob="vertical-quote1" id="vertical-quote1">No quote</p></article>'+
      '<article class="options-vertical-leg"><header><h3>Leg 2</h3><span>Second contract</span></header>'+
      '<label class="field">Action<select data-vertical="side2" id="vertical-side2" aria-label="Second vertical contract action">'+option('sell','Sell',true)+option('buy','Buy')+'</select></label>'+
      '<label class="field">Strike<select data-vertical="strike2" id="vertical-strike2" aria-label="Second vertical contract strike">'+option('','Load quotes')+'</select></label>'+
      '<label class="field">Entry premium per share<input data-vertical="entry2" id="vertical-entry2" type="number" min="0" max="1000000" step="any" aria-label="Second vertical contract entry premium"></label>'+
      '<p class="options-vertical-quote" data-ob="vertical-quote2" id="vertical-quote2">No quote</p></article></div>'+
      '<div class="options-vertical-summary options-metrics" data-ob="vertical-summary" aria-live="polite"></div>'+
      '<p class="options-vertical-status" data-ob="vertical-status" role="status">Load option prices to build a vertical spread.</p>'+
      '<div class="options-vertical-actions"><button type="button" class="btn small" data-vertical-action="use-pricing">Use selected quote prices</button>'+
      '<button type="button" class="btn primary" data-vertical-action="apply">Replace positions with this spread</button></div>'+
      '<p class="section-note">Entry premiums follow the selected quote method and remain editable. Max profit, max loss, breakeven and risk/reward use exact expiration intrinsic value and selected entry premiums, including fees. Applying replaces the current Options Builder position and updates the existing Chart Lab P&amp;L overlay.</p></div></section>'+
      '<div class="options-favorites"><select data-ob="favorite" aria-label="Starred trade presets"></select>'+
      '<button type="button" class="btn small" data-ob="favorite-toggle" aria-label="Star this trade">☆</button></div>'+
      '<div class="options-ruler-head"><div class="options-strike-heading"><h2>Strikes</h2>'+
      '<label class="options-strike-bar-mode">Bars <select data-ob="strike-bar-mode" aria-label="Strike bars" title="'+
      strikeBarDetails[state.strikeBars]+'">'+Object.entries(strikeBarModes).map(([mode,label])=>option(mode,label,mode===state.strikeBars)).join('')+
      '</select></label></div><p class="options-horizontal-hint">Drag ruler to pan · Drag leg to move · Hold to edit</p>'+
      '<p class="options-dock-hint">Drag scale to pan · Swipe legs outward · Hold to edit</p></div>'+
      '<div class="options-quick-add" role="group" aria-label="Add option legs">'+
      '<button type="button" class="btn small" data-quick-type="call" data-quick-side="buy">Buy Call</button>'+
      '<button type="button" class="btn small" data-quick-type="call" data-quick-side="sell"><span>Sell</span> Call</button>'+
      '<button type="button" class="btn small" data-quick-type="put" data-quick-side="buy"><span>Buy</span> Put</button>'+
      '<button type="button" class="btn small" data-quick-type="put" data-quick-side="sell"><span>Sell</span> Put</button></div>'+
      '<div class="options-strike-workspace"><div data-ob="ruler" class="options-ruler" role="group" aria-label="Strike ruler"></div>'+
      '<div class="options-dock-date" data-ob="dock-date"></div><div data-ob="dock-expirations"></div>'+
      '<div class="options-strike-bar-legend" data-ob="strike-bar-legend" hidden><span data-ob="strike-bar-key" hidden>'+
      '<span class="options-strike-call">Calls</span><span class="options-strike-put">Puts</span></span><span data-ob="strike-bar-note"></span></div>'+
      '<div class="options-strike-view"><label>Strike zoom <input data-ob="strike-zoom" type="range" min="0.1" max="4" step="0.05" value="'+rulerView.zoom+'"></label>'+
      '<button type="button" class="btn small" data-ob="ruler-reset">Reset view</button></div></div></div>'+
      '<div class="panel-body options-payoff">'+
      '<div class="options-payoff-head"><h2>Payoff</h2><div class="options-view-switch" role="group" aria-label="Payoff view">'+
      ['graph','table'].map(view => '<button type="button" data-scenario-view="'+view+'" aria-pressed="'+(state.view===view)+'">'+
      (view==='graph'?'Graph':'Table')+'</button>').join('')+'</div></div>'+
      '<div class="options-metrics" data-ob="metrics"></div><div class="subtle options-payoff-greeks" data-ob="payoff-greeks"></div><div class="options-plot" data-ob="plot"></div>'+
      '<div class="table-wrap options-scenario-table" data-ob="grid" hidden></div>'+
      '<div class="options-ranges" data-ob="range" hidden>'+
      '<label class="field options-date-control">Scenario date <output data-ob="date-output"></output>'+
      '<small class="options-scenario-endpoint" data-ob="scenario-end" aria-hidden="true">Expiry</small>'+
      '<input data-ob="scenario-time" type="range" aria-label="Scenario date" min="0" max="100" step="0.1" value="'+state.time+'">'+
      '<small class="options-scenario-endpoint" aria-hidden="true">Today</small></label>'+
      '<label class="field">Price range <output data-ob="range-output"></output><input data-ob="chart-range" type="range" min="5" max="80" value="'+state.chartRange+'"></label>'+
      '<label class="field">IV shift <output data-ob="iv-output"></output><input data-ob="scenario-iv" type="range" min="-50" max="150" value="'+esc(state.shift)+'"></label>'+
      '<label class="field options-date-control">Scenario underlying price <output data-ob="price-output"></output><input data-ob="scenario-price" type="range" min="0" max="100" value="'+state.focus+'"></label></div>'+
      '<details><summary>Pricing assumptions</summary><div class="options-fields options-assumptions">'+
      '<label class="field">Fallback IV (%)<input data-ob="iv" type="number" min="0.01" step="any" value="'+esc(state.iv)+'"></label>'+
      '<label class="field">IV shift (points)<input data-ob="shift" type="number" step="any" value="'+esc(state.shift)+'"></label>'+
      '<label class="field">Risk-free rate (%)<input data-ob="rate" type="number" step="any" value="'+esc(state.rate)+'"></label>'+
      '<label class="field">Dividend yield (%)<input data-ob="dividend" type="number" min="0" step="any" value="'+esc(state.dividend)+'"></label></div>'+
      '<p class="section-note">Pre-expiry uses European Black–Scholes with per-leg quoted IV when available. It estimates P&L through the first expiration and assumes settlement at the scenario price. Exercise and assignment, exit fees, and exchange schedule exceptions are outside the model.</p>'+
      '</details></div></section>'+
      '<details class="panel options-positions" id="options-positions" data-ob="positions" open><summary>Positions</summary><div class="panel-header"><div class="flex">'+
      '<button type="button" class="btn small" data-ob="refresh-legs">Refresh prices</button>'+
      '<button type="button" class="btn small" data-ob="clear">Clear</button>'+
      '<button type="button" class="btn small primary" data-ob="manual">Add manual leg</button></div></div>'+
      '<div class="table-wrap"><table class="data-table options-legs"><thead><tr><th>Side</th><th>Type</th><th>Strike</th><th>Expiration</th>'+
      '<th>Contracts</th><th>Entry per unit</th><th>Quotes</th><th></th></tr></thead><tbody data-ob="legs"></tbody></table></div>'+
      '<div class="panel-body"><div class="options-fields"><label class="field">Entry fee per contract<input data-ob="fee" type="number" min="0" step="any" value="'+esc(state.fee)+'"></label>'+
      '<label class="field">Net package premium in dollars<input data-ob="package" type="number" step="any" placeholder="Optional · credit is negative" value="'+esc(state.package)+'"></label></div>'+
      '<div class="options-estimates muted" data-ob="estimates"></div><div class="subtle" data-ob="greeks"></div></div></details>'+
      '<div class="panel" id="options-chain"><div class="panel-header"><h2>Options chain</h2></div><div class="panel-body options-fields">'+
      '<label class="field">Expiration<select data-ob="expiry"></select></label>'+
      '<label class="field">Strike window<select data-ob="width">'+[['0.05','±5%'],['0.10','±10%'],['0.15','±15%'],['0.30','±30%'],['0.6','±60%']].map(([v,label])=>option(v,label,v===state.width)).join('')+
      '</select></label><button type="button" class="btn" data-ob="refresh-chain">Load chain</button>'+
      '<span class="section-note">Latest Alpaca indicative prices · see timestamps</span></div>'+
      '<div class="table-wrap options-chain"><table class="data-table"><thead><tr><th>Type</th><th>Strike</th><th>Bid / ask</th><th>Quote time</th><th>Last trade</th><th>IV</th><th>Open interest</th><th></th></tr></thead><tbody data-ob="chain"></tbody></table></div></div>'+
      '<dialog class="options-leg-editor" data-ob="leg-editor" aria-labelledby="leg-edit-title"></dialog>';
    root.addEventListener('click',action);
    root.addEventListener('input',control);
    root.addEventListener('change',control);
    root.addEventListener('submit',saveLegEditor);
    $('leg-editor').addEventListener('close',event=>{
      if(!event.currentTarget.open){
        legEditor?.request?.abort();
        legEditor=null;
      }
    });
    const ruler = $('ruler');
    ruler.addEventListener('pointerdown',startDrag);
    ruler.addEventListener('pointermove',moveDrag);
    ruler.addEventListener('pointerup',endDrag);
    ruler.addEventListener('pointercancel',endDrag);
    ruler.addEventListener('lostpointercapture',endDrag);
    ruler.addEventListener('keydown',keyboardStrike);
    ruler.addEventListener('contextmenu',event=>{
      const marker=event.target.closest('[data-strike-leg]');
      if(!marker)return;
      event.preventDefault();
      endGesture();
      renderRuler();
      openLegEditor(Number(marker.dataset.strikeLeg));
    });
    let width = host.clientWidth;
    resize = new ResizeObserver(() => {
      if (!active() || root.clientWidth === width) return;
      width = root.clientWidth;
      renderRuler();
      refreshMarks();
    });
    resize.observe(host);
    positionDockControls();
    renderExpiry();
    renderChain();
    updatePositions();
    timer = setInterval(poll,20_000);
    document.addEventListener('visibilitychange',resumeQuotes);
    const code = optionsApprovalLink();
    if (code !== null) void approveBrowser(code);
    else if (ownerToken) void refreshChain({discover:!expirations.length});
    else setMessage('Use your quote link to load Alpaca prices.');

  }
  function resumeQuotes() {
    if(!document.hidden)void poll();
  }
  function positionDockControls(){
    const field=$('scenario-time').closest('label');
    const target=docked?$('dock-date'):$('range');
    if(field.parentElement!==target)target.prepend(field);
    const toolbar=root.querySelector('.options-toolbar');
    const setup=$('dock-setup');
    const expirations=$('expirations'),dates=$('dock-expirations');
    if(docked)dates.append(expirations);
    else setup.after(expirations);
    if(docked && toolbar.parentElement!==setup)setup.append(toolbar);
    if(!docked && toolbar.parentElement===setup)setup.before(toolbar);
  }
  return {mount,chartPositions,setContext(enabled,chart){
    if(!active())return;
    const layoutChanged=docked!==enabled;
    if(layoutChanged){
      docked=enabled;endGesture();
      positionDockControls();
    }
    const ticker=$('symbol');
    ticker.readOnly=Boolean(chart);
    ticker.title=chart?'Follows the Chart Lab ticker':'';
    if(chart&&state.symbol!==chart.symbol)switchSymbol(chart.symbol,chart.price);
    else if(layoutChanged){
      renderExpiry();renderRuler();refreshMarks();
    }
  },openApproval() {
    const code = optionsApprovalLink();
    if (active() && code !== null) void approveBrowser(code);
  },unmount() {
    clearInterval(timer);
    document.removeEventListener('visibilitychange',resumeQuotes);
    cancelQuotes();
    resize?.disconnect();
    cancel();
    endGesture();
    legEditor?.request?.abort();
    legEditor=null;
    root = null;
  }};
}
