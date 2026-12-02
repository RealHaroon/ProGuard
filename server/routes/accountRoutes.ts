import type { Express, NextFunction, Request, Response } from 'express';
import { freeEntitlement } from '../domain/billingEntitlements.ts';
import { validateTradingAccountInput } from '../domain/tradingAccount.ts';
import { getAdminFirestore } from '../firebaseAdmin.ts';
import {
  AccountConflictError,
  AccountLimitError,
  AccountNotFoundError,
  FirebaseAccountRepository,
} from '../repositories/firebaseAccountRepository.ts';
import { FirebaseBillingRepository } from '../repositories/firebaseBillingRepository.ts';

let resourcesPromise: Promise<{
  accounts: FirebaseAccountRepository;
  billing: FirebaseBillingRepository;
}> | null = null;

async function resources() {
  if (!resourcesPromise) {
    resourcesPromise = getAdminFirestore()
      .then((firestore) => ({
        accounts: new FirebaseAccountRepository(firestore),
        billing: new FirebaseBillingRepository(firestore),
      }))
      .catch((error) => {
        resourcesPromise = null;
        throw error;
      });
  }
  return resourcesPromise;
}

function asyncRoute(handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res, next).catch(next);
  };
}

function ownerUid(res: Response): string {
  const uid = res.locals.auth?.uid;
  if (typeof uid !== 'string' || !uid) throw new Error('Authenticated user context is missing.');
  return uid;
}

function validAccountId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function accountError(res: Response, error: unknown) {
  if (error instanceof AccountLimitError) return res.status(403).json({ ok: false, error: error.message });
  if (error instanceof AccountConflictError) return res.status(409).json({ ok: false, error: error.message });
  if (error instanceof AccountNotFoundError) return res.status(404).json({ ok: false, error: error.message });
  throw error;
}

export function registerAccountRoutes(app: Express, demoMode: boolean): void {
  app.get('/api/v2/accounts', asyncRoute(async (_req, res) => {
    const { accounts } = await resources();
    res.json({ ok: true, accounts: await accounts.list(ownerUid(res)) });
  }));

  app.post('/api/v2/accounts', asyncRoute(async (req, res) => {
    const validated = validateTradingAccountInput(req.body);
    if (!validated.ok) return res.status(400).json({ ok: false, error: validated.error });
    const uid = ownerUid(res);
    const { accounts, billing } = await resources();
    const storedEntitlement = await billing.findEntitlement(uid) || freeEntitlement(uid);
    const entitlement = demoMode
      ? { ...storedEntitlement, planTier: 'desk' as const, maxAccounts: 999 }
      : storedEntitlement;
    try {
      const createInput = demoMode ? validated.value : {
        ...validated.value,
        document: {
          ...validated.value.document,
          balance: validated.value.document.startBalance,
          equity: validated.value.document.startBalance,
          peakEquity: validated.value.document.startBalance,
          peakEodBalance: validated.value.document.startBalance,
          dayStartBalance: validated.value.document.startBalance,
          position: 0,
          status: 'protected' as const,
        },
      };
      const account = await accounts.create(uid, createInput, entitlement);
      res.status(201).json({ ok: true, account });
    } catch (error) {
      return accountError(res, error);
    }
  }));

  app.put('/api/v2/accounts/:accountId', asyncRoute(async (req, res) => {
    const accountId = req.params.accountId;
    if (!validAccountId(accountId)) return res.status(400).json({ ok: false, error: 'Invalid account ID.' });
    const validated = validateTradingAccountInput(req.body);
    if (!validated.ok) return res.status(400).json({ ok: false, error: validated.error });
    if (validated.value.id !== accountId) {
      return res.status(400).json({ ok: false, error: 'Account ID cannot be changed.' });
    }
    try {
      const account = await (await resources()).accounts.update(
        ownerUid(res),
        accountId,
        validated.value,
        demoMode
      );
      res.json({ ok: true, account });
    } catch (error) {
      return accountError(res, error);
    }
  }));

  app.delete('/api/v2/accounts/:accountId', asyncRoute(async (req, res) => {
    const accountId = req.params.accountId;
    if (!validAccountId(accountId)) return res.status(400).json({ ok: false, error: 'Invalid account ID.' });
    try {
      await (await resources()).accounts.archive(ownerUid(res), accountId);
      res.status(204).end();
    } catch (error) {
      return accountError(res, error);
    }
  }));
}
