const PROFIT = '#49d79d';
const LOSS = '#f08b82';
const MONEY = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2});
const SCALE_MONEY = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:1});
export const signedPayoff = value => (value>0?'+':value<0?'−':'')+MONEY.format(Math.abs(value));
export const payoffBandWidth = width => Math.min(210,Math.max(94,width*.21));

export function optionsPayoffPrimitive(series,readPayoff){
  let requestUpdate=()=>{};
  const renderer={draw(target){
    const {payoff,spot}=readPayoff();
    if(!payoff?.available)return;
    target.useMediaCoordinateSpace(({context:ctx,mediaSize:{width,height}})=>{
      if(width<145||height<85)return;
      const band=payoffBandWidth(width), left=width-band, zero=left+12, right=width-11;
      const top=38, bottom=height-9;
      const knots=payoff.knots.map(price=>series.priceToCoordinate(price)).filter(y=>y!=null&&y>top&&y<bottom);
      const rows=[...new Set([...knots,...Array.from({length:81},(_,i)=>top+(bottom-top)*i/80)])]
        .sort((a,b)=>a-b).map(y=>({y,price:series.coordinateToPrice(y)}))
        .filter(({price})=>Number.isFinite(price)&&price>=0)
        .map(({y,price})=>({y,pnl:payoff.pnlAt(price)})).filter(({pnl})=>Number.isFinite(pnl));
      if(rows.length<2)return;
      const spotY=spot>0?series.priceToCoordinate(spot):null;
      const spotPnl=spotY!=null&&spotY>=top&&spotY<=bottom?payoff.pnlAt(spot):null;
      const maximum=Math.max(1,...rows.map(({pnl})=>Math.abs(pnl)),Number.isFinite(spotPnl)?Math.abs(spotPnl):0);
      const x=pnl=>zero+Math.abs(pnl)/maximum*(right-zero);

      ctx.save();
      ctx.fillStyle='#16221eae';
      ctx.fillRect(left,0,band,height);
      ctx.strokeStyle='#547164';
      ctx.lineWidth=1;
      ctx.beginPath();
      ctx.moveTo(zero,top);
      ctx.lineTo(zero,bottom);
      ctx.stroke();
      ctx.fillStyle='#dce8df';
      ctx.font='600 11px system-ui, sans-serif';
      ctx.textBaseline='top';
      ctx.fillText(payoff.mode==='expiry'?'P&L at expiry':'Modeled P&L',zero,5);
      ctx.fillStyle='#a8b7b0';
      ctx.font='10px system-ui, sans-serif';
      ctx.fillText('$0',zero,21);
      const limit=SCALE_MONEY.format(maximum);
      ctx.fillText(limit,right-ctx.measureText(limit).width,21);

      ctx.lineWidth=2.5;
      ctx.lineJoin='round';
      for(const [negative,color] of [[false,PROFIT],[true,LOSS]]){
        ctx.beginPath();
        ctx.strokeStyle=color;
        for(let i=1;i<rows.length;i++){
          const a=rows[i-1],b=rows[i];
          const aMatches=(a.pnl<0)===negative,bMatches=(b.pnl<0)===negative;
          if(!aMatches&&!bMatches||a.pnl===0&&b.pnl===0)continue;
          const cross=aMatches===bMatches?0:a.y+(b.y-a.y)*a.pnl/(a.pnl-b.pnl);
          ctx.moveTo(aMatches?x(a.pnl):zero,aMatches?a.y:cross);
          ctx.lineTo(bMatches?x(b.pnl):zero,bMatches?b.y:cross);
        }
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
        ctx.arc(dotX,spotY,4,0,Math.PI*2);
        ctx.fill();
        const label=signedPayoff(spotPnl);
        ctx.font='600 11px system-ui, sans-serif';
        const box=Math.min(band-8,ctx.measureText(label).width+10);
        const labelX=Math.max(left+4,Math.min(dotX-box/2,width-box-4));
        const labelY=spotY-21<top?spotY+7:spotY-21;
        ctx.fillStyle='#101515';
        ctx.fillRect(labelX,labelY,box,15);
        ctx.fillStyle=color;
        ctx.fillText(label,labelX+5,labelY+1,box-10);
      }
      ctx.restore();
    });
  }};
  const views=[{zOrder:()=> 'normal',renderer:()=>renderer}];
  return {attached({requestUpdate:update}){requestUpdate=update;},detached(){requestUpdate=()=>{};},
    paneViews:()=>views,refresh:()=>requestUpdate()};
}
