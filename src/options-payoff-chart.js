const PROFIT = '#49d79d';
const LOSS = '#f08b82';
const PROFIT_FILL = '#267659';
const LOSS_FILL = '#9b4848';
const MONEY = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2});
const SCALE_MONEY = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:1});
const DATE_LABEL = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric'});
const TIME_LABEL = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',
  hour:'numeric',minute:'2-digit',timeZoneName:'short'});
export const signedPayoff = value => (value>0?'+':value<0?'−':'')+MONEY.format(Math.abs(value));
export const MIN_PAYOFF_SIZE = 5;
const defaultBandWidth = width => Math.min(210,Math.max(94,width*.21));
const previousMinPlotWidth = width => Math.max(64,defaultBandWidth(width)*.5)-21;
export function payoffPlotWidth(width,size=100){
  const minimum=previousMinPlotWidth(width);
  const preferred=size<50?minimum*size/50:Math.max(minimum,defaultBandWidth(width)*size/100-21);
  return Math.min(width*.6-21,preferred);
}
export function payoffSizeForWidth(width,plotWidth){
  const minimum=previousMinPlotWidth(width);
  return plotWidth<=minimum?50*plotWidth/minimum:100*(plotWidth+21)/defaultBandWidth(width);
}
export const payoffDateLabel = (date,intraday) => (intraday?TIME_LABEL:DATE_LABEL).format(date);

const chartTimeMs = time => typeof time==='number'?time*1000:Date.parse(time+'T00:00:00Z');
export function payoffDateBracket(times,date){
  if(!times.length||!Number.isFinite(date)||date<chartTimeMs(times[0])||date>chartTimeMs(times.at(-1)))return null;
  let low=0,high=times.length-1;
  while(low<high){
    const middle=Math.floor((low+high)/2);
    if(chartTimeMs(times[middle])<date)low=middle+1;
    else high=middle;
  }
  const end=times[low],endMs=chartTimeMs(end);
  if(endMs===date)return {start:end,end,fraction:0};
  const start=times[low-1],startMs=chartTimeMs(start);
  return {start,end,fraction:(date-startMs)/(endMs-startMs)};
}

function payoffTailEnd(payoff,maxVisiblePrice){
  const lastKnot=Math.max(...payoff.knots),direction=payoff.tailDirection;
  if(!direction||!(maxVisiblePrice>lastKnot))return null;
  const payoffInTail=price=>direction*payoff.pnlAt(price);
  if(!(payoffInTail(maxVisiblePrice)>0))return null;
  const target=3*payoff.cappedMagnitude;
  const fallback=lastKnot+Math.max(lastKnot*.09,2);
  if(!(target>0)||payoffInTail(lastKnot)>=target)
    return Math.min(fallback,maxVisiblePrice);
  if(payoffInTail(maxVisiblePrice)<target)return maxVisiblePrice;
  let low=lastKnot,high=maxVisiblePrice;
  for(let i=0;i<32;i++){
    const mid=(low+high)/2;
    if(payoffInTail(mid)>=target)high=mid;
    else low=mid;
  }
  return high;
}

export function optionsPayoffPrimitive(series,readPayoff,timeScale,{labelDate=false,intraday=false,onResizeCorner}={}){
  let requestUpdate=()=>{};
  const renderer={draw(target){
    const {payoff,spot,dateX,size}=readPayoff();
    if(!payoff?.available){onResizeCorner?.(null);return;}
    const zero=dateX();
    target.useMediaCoordinateSpace(({context:ctx,mediaSize:{width,height}})=>{
      if(zero==null||zero<0||zero>=width||width<145||height<85){onResizeCorner?.(null);return;}
      const right=Math.min(width-4,zero+payoffPlotWidth(width,size)),plotWidth=right-zero;
      const left=Math.max(0,zero-Math.min(8,plotWidth*.2));
      const band=right-left+Math.min(5,plotWidth*.12);
      const top=38, bottom=height-9;
      const hasRoom=plotWidth>=2,hasLabels=plotWidth>=36;
      onResizeCorner?.(hasRoom?right+3:null);
      ctx.save();
      if(hasRoom){
        ctx.fillStyle='#16221eae';
        ctx.fillRect(left,0,band,height);
      }
      ctx.strokeStyle='#547164';
      ctx.lineWidth=1;
      ctx.beginPath();
      ctx.moveTo(zero,top);
      ctx.lineTo(zero,height);
      ctx.stroke();
      if(!hasRoom){ctx.restore();return;}
      const tailPrice=payoffTailEnd(payoff,series.coordinateToPrice(top));
      const tailY=tailPrice==null?null:series.priceToCoordinate(tailPrice);
      const shorten=tailY!=null&&tailY>top&&tailY<bottom&&
        Math.sign(payoff.pnlAt(tailPrice))===payoff.tailDirection;
      const curveTop=shorten?tailY:top;
      const spotY=spot>0?series.priceToCoordinate(spot):null;
      const knots=[...payoff.knots.map(price=>series.priceToCoordinate(price)),spotY]
        .filter(y=>y!=null&&y>curveTop&&y<bottom);
      const rows=[...new Set([...knots,...Array.from({length:81},(_,i)=>curveTop+(bottom-curveTop)*i/80)])]
        .sort((a,b)=>a-b).map(y=>({y,price:series.coordinateToPrice(y)}))
        .filter(({price})=>Number.isFinite(price)&&price>=0)
        .map(({y,price})=>({y,price,pnl:payoff.pnlAt(price)})).filter(({pnl})=>Number.isFinite(pnl));
      if(rows.length<2){ctx.restore();return;}
      const spotPnl=spotY!=null&&spotY>=top&&spotY<=bottom?payoff.pnlAt(spot):null;
      const maximum=Math.max(1,...rows.map(({pnl})=>Math.abs(pnl)),Number.isFinite(spotPnl)?Math.abs(spotPnl):0);
      const x=pnl=>zero+Math.abs(pnl)/maximum*(right-zero);

      if(hasLabels){
        ctx.fillStyle='#dce8df';
        ctx.font='600 11px system-ui, sans-serif';
        ctx.textBaseline='top';
        ctx.fillText(payoff.mode==='expiry'?'P&L at expiry':'Modeled P&L',zero,5,plotWidth);
        ctx.fillStyle='#a8b7b0';
        ctx.font='10px system-ui, sans-serif';
        ctx.fillText('$0',zero,21);
        const limit=SCALE_MONEY.format(maximum);
        ctx.fillText(limit,right-ctx.measureText(limit).width,21);
      }

      ctx.lineWidth=Math.min(2.5,plotWidth/5);
      ctx.lineJoin='round';
      for(const [negative,color,fill] of [[false,PROFIT,PROFIT_FILL],[true,LOSS,LOSS_FILL]]){
        const segments=[];
        for(let i=1;i<rows.length;i++){
          const a=rows[i-1],b=rows[i];
          const aMatches=(a.pnl<0)===negative,bMatches=(b.pnl<0)===negative;
          if(!aMatches&&!bMatches||a.pnl===0&&b.pnl===0)continue;
          const cross=aMatches===bMatches?0:a.y+(b.y-a.y)*a.pnl/(a.pnl-b.pnl);
          segments.push([aMatches?x(a.pnl):zero,aMatches?a.y:cross,bMatches?x(b.pnl):zero,bMatches?b.y:cross]);
        }
        if(!segments.length)continue;
        ctx.fillStyle=fill;
        ctx.beginPath();
        for(const [ax,ay,bx,by] of segments){
          ctx.moveTo(zero,ay);
          ctx.lineTo(ax,ay);
          ctx.lineTo(bx,by);
          ctx.lineTo(zero,by);
          ctx.closePath();
        }
        ctx.fill();
        ctx.strokeStyle=color;
        ctx.beginPath();
        for(const [ax,ay,bx,by] of segments){
          ctx.moveTo(ax,ay);
          ctx.lineTo(bx,by);
        }
        ctx.stroke();
      }

      const tip=rows[0];
      if(tailPrice!=null&&tip.price>Math.max(...payoff.knots)&&Math.sign(tip.pnl)===payoff.tailDirection){
        const next=rows[Math.min(3,rows.length-1)];
        const tipX=x(tip.pnl);
        const angle=Math.atan2(tip.y-next.y,tipX-x(next.pnl));
        const arrowSize=Math.min(8,plotWidth/4);
        ctx.strokeStyle=tip.pnl<0?LOSS:PROFIT;
        ctx.lineWidth=Math.min(2,arrowSize/2);
        ctx.beginPath();
        ctx.moveTo(tipX-arrowSize*Math.cos(angle-.55),tip.y-arrowSize*Math.sin(angle-.55));
        ctx.lineTo(tipX,tip.y);
        ctx.lineTo(tipX-arrowSize*Math.cos(angle+.55),tip.y-arrowSize*Math.sin(angle+.55));
        ctx.stroke();
      }
      if(Number.isFinite(spotPnl)){
        const dotX=x(spotPnl), color=spotPnl<0?LOSS:PROFIT;
        ctx.strokeStyle='#90a599';
        ctx.lineWidth=1;
        ctx.setLineDash([3,3]);
        ctx.beginPath();
        ctx.moveTo(left,spotY);
        ctx.lineTo(right,spotY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle=color;
        ctx.beginPath();
        ctx.arc(dotX,spotY,Math.min(4,plotWidth/5),0,Math.PI*2);
        ctx.fill();
        if(hasLabels){
          const label=signedPayoff(spotPnl);
          ctx.font='600 11px system-ui, sans-serif';
          const box=Math.min(band-8,ctx.measureText(label).width+10);
          const labelX=Math.max(left+4,Math.min(dotX-box/2,right-box));
          const labelY=spotY-21<top?spotY+7:spotY-21;
          ctx.fillStyle='#101515';
          ctx.fillRect(labelX,labelY,box,15);
          ctx.fillStyle=color;
          ctx.fillText(label,labelX+5,labelY+1,box-10);
        }
      }
      ctx.restore();
    });
  }};
  const views=[{zOrder:()=> 'normal',renderer:()=>renderer}];
  const dateView=labelDate?[{
    coordinate:()=>readPayoff().dateX()??0,
    visible(){const x=readPayoff().dateX();return x!=null&&x>=0&&x<timeScale.width();},
    text:()=>{const {payoff}=readPayoff();return payoff?.available?payoffDateLabel(payoff.date,intraday):'';},
    textColor:()=> '#edf2f8',backColor:()=> '#36564e'
  }]:[];
  return {attached({requestUpdate:update}){requestUpdate=update;},detached(){requestUpdate=()=>{};},
    paneViews:()=>views,timeAxisViews:()=>dateView,refresh:()=>requestUpdate()};
}
