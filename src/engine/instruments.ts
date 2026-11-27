export type AssetClass = 'Futures' | 'Commodities' | 'Forex' | 'Options' | 'Crypto';

export interface InstrumentSpec {
  symbol: string;
  root: string;
  name: string;
  assetClass: AssetClass;
  unitLabel: 'contracts' | 'lots' | 'options' | 'units';
  pointValue: number; // $ P&L per 1.00 price move per 1 unit
  tickSize: number;
  tickValue: number; // $ P&L per tick
  basePrice: number;
  decimals: number;
}

export const INSTRUMENTS: InstrumentSpec[] = [
  // Index Futures
  { symbol: 'NQ', root: 'NQ', name: 'E-mini Nasdaq-100', assetClass: 'Futures', unitLabel: 'contracts', pointValue: 20, tickSize: 0.25, tickValue: 5, basePrice: 21000, decimals: 2 },
  { symbol: 'MNQ', root: 'NQ', name: 'Micro E-mini Nasdaq-100', assetClass: 'Futures', unitLabel: 'contracts', pointValue: 2, tickSize: 0.25, tickValue: 0.5, basePrice: 21000, decimals: 2 },
  { symbol: 'ES', root: 'ES', name: 'E-mini S&P 500', assetClass: 'Futures', unitLabel: 'contracts', pointValue: 50, tickSize: 0.25, tickValue: 12.5, basePrice: 5980, decimals: 2 },
  { symbol: 'MES', root: 'ES', name: 'Micro E-mini S&P 500', assetClass: 'Futures', unitLabel: 'contracts', pointValue: 5, tickSize: 0.25, tickValue: 1.25, basePrice: 5980, decimals: 2 },
  { symbol: 'YM', root: 'YM', name: 'E-mini Dow ($5)', assetClass: 'Futures', unitLabel: 'contracts', pointValue: 5, tickSize: 1, tickValue: 5, basePrice: 44120, decimals: 0 },
  { symbol: 'RTY', root: 'RTY', name: 'E-mini Russell 2000', assetClass: 'Futures', unitLabel: 'contracts', pointValue: 50, tickSize: 0.1, tickValue: 5, basePrice: 2340.5, decimals: 2 },

  // Commodities (Metals, Energy, Ag)
  { symbol: 'GC', root: 'GC', name: 'Gold Futures (100 oz)', assetClass: 'Commodities', unitLabel: 'contracts', pointValue: 100, tickSize: 0.1, tickValue: 10, basePrice: 2680, decimals: 2 },
  { symbol: 'MGC', root: 'GC', name: 'Micro Gold (10 oz)', assetClass: 'Commodities', unitLabel: 'contracts', pointValue: 10, tickSize: 0.1, tickValue: 1, basePrice: 2680, decimals: 2 },
  { symbol: 'XAUUSD', root: 'GC', name: 'Spot Gold / USD (100 oz)', assetClass: 'Commodities', unitLabel: 'lots', pointValue: 100, tickSize: 0.1, tickValue: 10, basePrice: 2680, decimals: 2 },
  { symbol: 'SI', root: 'SI', name: 'Silver Futures (5,000 oz)', assetClass: 'Commodities', unitLabel: 'contracts', pointValue: 5000, tickSize: 0.005, tickValue: 25, basePrice: 31.4, decimals: 3 },
  { symbol: 'CL', root: 'CL', name: 'WTI Crude Oil (1,000 bbl)', assetClass: 'Commodities', unitLabel: 'contracts', pointValue: 1000, tickSize: 0.01, tickValue: 10, basePrice: 70.5, decimals: 2 },
  { symbol: 'MCL', root: 'CL', name: 'Micro Crude Oil (100 bbl)', assetClass: 'Commodities', unitLabel: 'contracts', pointValue: 100, tickSize: 0.01, tickValue: 1, basePrice: 70.5, decimals: 2 },
  { symbol: 'NG', root: 'NG', name: 'Henry Hub Natural Gas', assetClass: 'Commodities', unitLabel: 'contracts', pointValue: 10000, tickSize: 0.001, tickValue: 10, basePrice: 3.18, decimals: 3 },

  // Forex (Spot Lots & FX Futures)
  { symbol: 'EURUSD', root: 'EURUSD', name: 'EUR / USD (1 Std Lot)', assetClass: 'Forex', unitLabel: 'lots', pointValue: 100000, tickSize: 0.0001, tickValue: 10, basePrice: 1.085, decimals: 4 },
  { symbol: 'GBPUSD', root: 'GBPUSD', name: 'GBP / USD (1 Std Lot)', assetClass: 'Forex', unitLabel: 'lots', pointValue: 100000, tickSize: 0.0001, tickValue: 10, basePrice: 1.268, decimals: 4 },
  { symbol: 'USDJPY', root: 'USDJPY', name: 'USD / JPY (1 Std Lot)', assetClass: 'Forex', unitLabel: 'lots', pointValue: 650, tickSize: 0.01, tickValue: 6.5, basePrice: 154.2, decimals: 2 },
  { symbol: 'AUDUSD', root: 'AUDUSD', name: 'AUD / USD (1 Std Lot)', assetClass: 'Forex', unitLabel: 'lots', pointValue: 100000, tickSize: 0.0001, tickValue: 10, basePrice: 0.654, decimals: 4 },
  { symbol: 'USDCAD', root: 'USDCAD', name: 'USD / CAD (1 Std Lot)', assetClass: 'Forex', unitLabel: 'lots', pointValue: 72000, tickSize: 0.0001, tickValue: 7.2, basePrice: 1.392, decimals: 4 },
  { symbol: '6E', root: 'EURUSD', name: 'Euro FX Futures', assetClass: 'Forex', unitLabel: 'contracts', pointValue: 125000, tickSize: 0.00005, tickValue: 6.25, basePrice: 1.085, decimals: 4 },

  // Options (100x Equity / Index Option Contracts)
  { symbol: 'SPY', root: 'SPY', name: 'SPY 0DTE Options (100x)', assetClass: 'Options', unitLabel: 'options', pointValue: 100, tickSize: 0.01, tickValue: 1, basePrice: 5.4, decimals: 2 },
  { symbol: 'QQQ', root: 'QQQ', name: 'QQQ 0DTE Options (100x)', assetClass: 'Options', unitLabel: 'options', pointValue: 100, tickSize: 0.01, tickValue: 1, basePrice: 6.2, decimals: 2 },
  { symbol: 'SPX', root: 'SPX', name: 'SPX Index Options (100x)', assetClass: 'Options', unitLabel: 'options', pointValue: 100, tickSize: 0.05, tickValue: 5, basePrice: 24.5, decimals: 2 },
  { symbol: 'IWM', root: 'IWM', name: 'IWM Options (100x)', assetClass: 'Options', unitLabel: 'options', pointValue: 100, tickSize: 0.01, tickValue: 1, basePrice: 3.15, decimals: 2 },
  { symbol: 'NVDA', root: 'NVDA', name: 'NVDA Options (100x)', assetClass: 'Options', unitLabel: 'options', pointValue: 100, tickSize: 0.01, tickValue: 1, basePrice: 4.85, decimals: 2 },
  { symbol: 'TSLA', root: 'TSLA', name: 'TSLA Options (100x)', assetClass: 'Options', unitLabel: 'options', pointValue: 100, tickSize: 0.01, tickValue: 1, basePrice: 8.1, decimals: 2 },
  { symbol: 'AAPL', root: 'AAPL', name: 'AAPL Options (100x)', assetClass: 'Options', unitLabel: 'options', pointValue: 100, tickSize: 0.01, tickValue: 1, basePrice: 3.4, decimals: 2 },

  // Crypto
  { symbol: 'BTCUSD', root: 'BTC', name: 'Bitcoin Spot / Perp (1 BTC)', assetClass: 'Crypto', unitLabel: 'units', pointValue: 1, tickSize: 1, tickValue: 1, basePrice: 94500, decimals: 2 },
  { symbol: 'ETHUSD', root: 'ETH', name: 'Ethereum Spot / Perp (1 ETH)', assetClass: 'Crypto', unitLabel: 'units', pointValue: 1, tickSize: 0.1, tickValue: 0.1, basePrice: 3320, decimals: 2 },
];

export const INSTRUMENT_MAP: Record<string, InstrumentSpec> = Object.fromEntries(
  INSTRUMENTS.map((inst) => [inst.symbol, inst])
);

export const ASSET_CLASSES: AssetClass[] = ['Futures', 'Commodities', 'Forex', 'Options', 'Crypto'];

export function getInstrumentSpec(symbol: string): InstrumentSpec {
  const clean = symbol.trim().toUpperCase();
  if (INSTRUMENT_MAP[clean]) return INSTRUMENT_MAP[clean];
  // Check if option contract ticker like "SPY 595C" or "NVDA 145P"
  const prefix = clean.split(/[\s_]/)[0];
  if (INSTRUMENT_MAP[prefix]) {
    return { ...INSTRUMENT_MAP[prefix], symbol: clean };
  }
  return {
    symbol: clean || 'CUSTOM',
    root: clean || 'CUSTOM',
    name: `${clean || 'Custom'} Instrument`,
    assetClass: 'Futures',
    unitLabel: 'contracts',
    pointValue: 20,
    tickSize: 0.25,
    tickValue: 5,
    basePrice: 100,
    decimals: 2,
  };
}

/**
 * Derives coherent live multi-asset prices from the NQ reference tick so
 * Futures, Commodities, Forex, Options, and Crypto accounts all mark-to-market
 * smoothly in real time during live SSE streaming and fast-drop tests.
 */
export function deriveSymbolPrices(nqPrice: number, esPrice?: number): Record<string, number> {
  const pctMove = (nqPrice - 21000) / 21000;
  const out: Record<string, number> = {};
  for (const inst of INSTRUMENTS) {
    if (inst.symbol === 'NQ' || inst.symbol === 'MNQ') {
      out[inst.symbol] = nqPrice;
    } else if ((inst.symbol === 'ES' || inst.symbol === 'MES') && esPrice !== undefined) {
      out[inst.symbol] = esPrice;
    } else {
      // Options & high-beta commodities react slightly faster to equity swings
      const beta =
        inst.assetClass === 'Options'
          ? 12.0
          : inst.assetClass === 'Forex'
          ? 0.45
          : inst.assetClass === 'Commodities'
          ? 1.8
          : 1.0;
      const raw = inst.basePrice * (1 + pctMove * beta);
      const factor = Math.pow(10, inst.decimals);
      out[inst.symbol] = Math.max(inst.tickSize, Math.round(raw * factor) / factor);
    }
  }
  return out;
}
