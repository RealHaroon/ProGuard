import type { PaperOrderSide } from './domain/orderLifecycle.ts';

export interface PaperOrderApiInput {
  accountId: string;
  symbol: string;
  side: PaperOrderSide;
  quantity: number;
  requestedPrice: number;
  reduceOnly?: boolean;
}

export type PaperOrderApiValidation =
  | { ok: true; value: PaperOrderApiInput }
  | { ok: false; error: string };

const INSTRUMENT_FAMILIES: Record<string, string> = {
  NQ: 'NQ',
  MNQ: 'NQ',
  NAS100: 'NQ',
  US100: 'NQ',
  ES: 'ES',
  MES: 'ES',
  SPX500: 'ES',
};

export function sameInstrumentFamily(left: string, right: string): boolean {
  const leftSymbol = left.trim().toUpperCase();
  const rightSymbol = right.trim().toUpperCase();
  return (INSTRUMENT_FAMILIES[leftSymbol] || leftSymbol)
    === (INSTRUMENT_FAMILIES[rightSymbol] || rightSymbol);
}

export function validatePaperOrderApiInput(body: unknown): PaperOrderApiValidation {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const value = body as Record<string, unknown>;
  const accountId = typeof value.accountId === 'string' ? value.accountId.trim() : '';
  const symbol = typeof value.symbol === 'string' ? value.symbol.trim().toUpperCase() : '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(accountId)) {
    return { ok: false, error: 'accountId has an invalid format.' };
  }
  if (!/^[A-Z0-9./_-]{1,32}$/.test(symbol)) {
    return { ok: false, error: 'symbol has an invalid format.' };
  }
  if (value.reduceOnly !== undefined && typeof value.reduceOnly !== 'boolean') {
    return { ok: false, error: 'reduceOnly must be a boolean.' };
  }
  if (value.side !== 'buy' && value.side !== 'sell') {
    return { ok: false, error: "side must be 'buy' or 'sell'." };
  }
  if (!Number.isSafeInteger(value.quantity) || Number(value.quantity) < 1 || Number(value.quantity) > 100) {
    return { ok: false, error: 'quantity must be an integer from 1 to 100.' };
  }
  if (typeof value.requestedPrice !== 'number' || !Number.isFinite(value.requestedPrice) || value.requestedPrice <= 0) {
    return { ok: false, error: 'requestedPrice must be a positive finite number.' };
  }
  return {
    ok: true,
    value: {
      accountId,
      symbol,
      side: value.side,
      quantity: Number(value.quantity),
      ...(value.reduceOnly === true ? { reduceOnly: true } : {}),
      requestedPrice: value.requestedPrice,
    },
  };
}
