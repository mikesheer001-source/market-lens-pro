import {stamp} from './engine.js';

export function parseChartRatio(query) {
  return /^([A-Z0-9.^_-]{1,20})\s*\/\s*([A-Z0-9.^_-]{1,20})$/.exec(query.trim().toUpperCase())?.slice(1) ?? null;
}

// Each ratio uses matching bars. The wicks bound the possible intrabar ratio,
// since the component highs and lows may have happened at different moments.
export function ratioBars(numerator, denominator, identical = false) {
  const byTime = new Map(denominator.map(bar => [stamp(bar.time), bar]));
  return numerator.flatMap(bar => {
    const divisor = byTime.get(stamp(bar.time));
    if (!divisor) return [];
    const open = identical ? 1 : bar.open / divisor.open;
    const close = identical ? 1 : bar.close / divisor.close;
    const high = identical ? 1 : bar.high / divisor.low;
    const low = identical ? 1 : bar.low / divisor.high;
    if (![open, close, high, low].every(value => Number.isFinite(value) && value > 0)) return [];
    return [{
      time: bar.time, open, close, high: Math.max(high, open, close),
      low: Math.min(low, open, close), approximateOhlc: !identical
    }];
  });
}
