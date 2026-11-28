export interface ValidatedOrderInput {
  orderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  qty: number;
  copierMode: 'cloud' | 'local';
}

export interface ValidatedCopierLeg {
  accountId: string;
  qty: number;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

const SAFE_ID = /^[A-Za-z0-9._:-]+$/;
const SAFE_SYMBOL = /^[A-Za-z0-9./_-]+$/;

function safeString(value: unknown, field: string, maxLength: number, pattern: RegExp): ValidationResult<string> {
  if (typeof value !== 'string') return { ok: false, error: `${field} must be a string.` };
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength || !pattern.test(normalized)) {
    return { ok: false, error: `${field} has an invalid format.` };
  }
  return { ok: true, value: normalized };
}

function positiveQuantity(value: unknown): ValidationResult<number> {
  const qty = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 100) {
    return { ok: false, error: 'qty must be an integer from 1 to 100.' };
  }
  return { ok: true, value: qty };
}

export function validateOrderInput(body: unknown): ValidationResult<ValidatedOrderInput> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const input = body as Record<string, unknown>;
  const orderId = safeString(input.orderId, 'orderId', 128, SAFE_ID);
  if (!orderId.ok) return orderId;
  const symbol = safeString(input.symbol, 'symbol', 32, SAFE_SYMBOL);
  if (!symbol.ok) return symbol;
  if (input.side !== 'buy' && input.side !== 'sell') {
    return { ok: false, error: "side must be 'buy' or 'sell'." };
  }
  const qty = positiveQuantity(input.qty);
  if (!qty.ok) return qty;
  const copierMode = input.copierMode ?? 'cloud';
  if (copierMode !== 'cloud' && copierMode !== 'local') {
    return { ok: false, error: "copierMode must be 'cloud' or 'local'." };
  }
  return {
    ok: true,
    value: { orderId: orderId.value, symbol: symbol.value, side: input.side, qty: qty.value, copierMode },
  };
}

export function validateCopierDispatch(body: unknown): ValidationResult<{
  order: Omit<ValidatedOrderInput, 'qty'>;
  legs: ValidatedCopierLeg[];
}> {
  const base = validateOrderInput({ ...(body as object), qty: 1 });
  if (!base.ok) return base;
  const input = body as Record<string, unknown>;
  if (!Array.isArray(input.legs) || input.legs.length < 1 || input.legs.length > 100) {
    return { ok: false, error: 'legs must contain 1 to 100 account orders.' };
  }
  const legs: ValidatedCopierLeg[] = [];
  for (const rawLeg of input.legs) {
    if (!rawLeg || typeof rawLeg !== 'object' || Array.isArray(rawLeg)) {
      return { ok: false, error: 'Each copier leg must be an object.' };
    }
    const leg = rawLeg as Record<string, unknown>;
    const accountId = safeString(leg.accountId, 'accountId', 128, SAFE_ID);
    if (!accountId.ok) return accountId;
    const qty = positiveQuantity(leg.qty);
    if (!qty.ok) return qty;
    legs.push({ accountId: accountId.value, qty: qty.value });
  }
  const { qty: _qty, ...order } = base.value;
  return { ok: true, value: { order, legs } };
}
