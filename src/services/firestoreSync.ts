import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  query,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { INITIAL_ACCOUNTS, INITIAL_PAYOUTS, REAL_FIRM_RULEBOOK } from '../engine/defaultData';
import {
  AuditLogRecord,
  BillingCycle,
  FirmRuleRecord,
  LedgerEntryRecord,
  PayoutRecord,
  PlanTier,
  ShareLinkRecord,
  TradingAccount,
  UserProfileRecord,
} from '../engine/types';

function cleanId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
}

export async function ensureDemoWorkspaceSeed(uid: string): Promise<void> {
  const isEmpty = async (collectionName: string) => {
    const snapshot = await getDocs(
      query(collection(db, 'users', uid, collectionName), where('ownerId', '==', uid), limit(1))
    );
    return snapshot.empty;
  };

  try {
    if (await isEmpty('accounts')) {
      for (const account of INITIAL_ACCOUNTS) await saveAccountCloud(uid, account, true);
    }
    if (await isEmpty('payouts')) {
      for (const payout of INITIAL_PAYOUTS) await createPayoutCloud(uid, payout);
    }
    if (await isEmpty('firmRules')) {
      for (const rule of REAL_FIRM_RULEBOOK) await saveFirmRuleCloud(uid, rule, true);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/demo-seed`);
  }
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        email: email.slice(0, 200),
        displayName: (displayName || 'ProGuard Trader').slice(0, 120),
        planTier: 'funded_pro',
        billingCycle: 'monthly',
        subscriptionStatus: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserProfileCloud(
  uid: string,
  patch: {
    planTier?: PlanTier;
    billingCycle?: BillingCycle;
    acceptedTermsVersion?: string;
  }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveAccountCloud(uid: string, acct: TradingAccount, isNew: boolean): Promise<void> {
  const id = cleanId(acct.id);
  const path = `users/${uid}/accounts/${id}`;
  try {
    const ref = doc(db, 'users', uid, 'accounts', id);
    if (isNew) {
      await setDoc(ref, {
        ownerId: uid,
        accountName: acct.accountName.slice(0, 80),
        firm: acct.firm.slice(0, 64),
        accountType: acct.accountType.slice(0, 32),
        broker: acct.broker,
        startBalance: acct.rules.startBalance,
        balance: acct.state.balance,
        equity: acct.state.equity,
        peakEquity: acct.state.peakEquity,
        peakEodBalance: acct.state.peakEodBalance,
        dayStartBalance: acct.state.dayStartBalance,
        maxDrawdown: acct.rules.maxDrawdown,
        dailyLossLimit: acct.rules.dailyLossLimit,
        ddType: acct.rules.ddType,
        lockAtStart: acct.rules.lockAtStart,
        dailyBasis: acct.rules.dailyBasis,
        maxContracts: Math.round(acct.maxContracts),
        copierPolicy: acct.copierPolicy,
        copierAck: acct.copierAck,
        newsBlackoutMin: Math.round(acct.newsBlackoutMin),
        ...(acct.consistencyPct !== null ? { consistencyPct: acct.consistencyPct } : {}),
        minTradingDays: Math.round(acct.minTradingDays),
        ...(acct.profitTarget !== null ? { profitTarget: acct.profitTarget } : {}),
        ...(acct.verifiedOn ? { verifiedOn: acct.verifiedOn } : {}),
        multiplier: acct.multiplier,
        symbol: acct.symbol,
        position: Math.round(acct.position),
        avgPrice: acct.avgPrice,
        pointValue: acct.pointValue,
        safetyPct: acct.safetyPct,
        status: acct.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        balance: acct.state.balance,
        equity: acct.state.equity,
        peakEquity: acct.state.peakEquity,
        peakEodBalance: acct.state.peakEodBalance,
        dayStartBalance: acct.state.dayStartBalance,
        broker: acct.broker,
        multiplier: acct.multiplier,
        position: Math.round(acct.position),
        avgPrice: acct.avgPrice,
        status: acct.status,
        copierAck: acct.copierAck,
        ...(acct.verifiedOn ? { verifiedOn: acct.verifiedOn } : {}),
        maxContracts: Math.round(acct.maxContracts),
        copierPolicy: acct.copierPolicy,
        safetyPct: acct.safetyPct,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function appendLedgerEntryCloud(uid: string, entry: LedgerEntryRecord): Promise<void> {
  const id = cleanId(entry.id);
  const path = `users/${uid}/ledger/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'ledger', id), {
      ownerId: uid,
      seq: Math.round(entry.seq),
      kind: entry.kind,
      recordedAt: entry.recordedAt,
      prevHash: entry.prevHash,
      hash: entry.hash,
      accountId: entry.accountId.slice(0, 80),
      propFirm: entry.propFirm.slice(0, 64),
      brokerOrderId: entry.brokerOrderId.slice(0, 80),
      symbol: entry.symbol.slice(0, 16),
      side: entry.side,
      qty: entry.qty,
      entryTime: entry.entryTime.slice(0, 40),
      exitTime: entry.exitTime.slice(0, 40),
      entryPrice: entry.entryPrice,
      exitPrice: entry.exitPrice,
      pointValue: entry.pointValue,
      marginUsed: entry.marginUsed,
      commission: entry.commission,
      fees: entry.fees,
      grossPnl: entry.grossPnl,
      netPnl: entry.netPnl,
      result: entry.result,
      setup: entry.setup.slice(0, 40),
      ...(entry.correctsSeq !== undefined ? { correctsSeq: Math.round(entry.correctsSeq) } : {}),
      ...(entry.reason ? { reason: entry.reason.slice(0, 240) } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createPayoutCloud(uid: string, rec: PayoutRecord): Promise<void> {
  const id = cleanId(rec.id);
  const path = `users/${uid}/payouts/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'payouts', id), {
      ownerId: uid,
      firm: rec.firm.slice(0, 64),
      kind: rec.kind,
      category: rec.category.slice(0, 32),
      amount: rec.amount,
      recordedDate: rec.recordedDate.slice(0, 20),
      note: rec.note.slice(0, 160),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveShareLinkCloud(uid: string, link: ShareLinkRecord, isRevoke = false): Promise<void> {
  const id = cleanId(link.id);
  const path = `users/${uid}/shareLinks/${id}`;
  try {
    const ref = doc(db, 'users', uid, 'shareLinks', id);
    if (isRevoke) {
      await updateDoc(ref, { revoked: true, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        tokenHash: link.tokenHash.slice(0, 64),
        label: link.label.slice(0, 80),
        scopes: link.scopes.slice(0, 5),
        expiresAt: link.expiresAt,
        revoked: link.revoked,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isRevoke ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveFirmRuleCloud(uid: string, rule: FirmRuleRecord, isNew: boolean): Promise<void> {
  const id = cleanId(rule.id);
  const path = `users/${uid}/firmRules/${id}`;
  try {
    const ref = doc(db, 'users', uid, 'firmRules', id);
    if (isNew) {
      await setDoc(ref, {
        ownerId: uid,
        firm: rule.firm.slice(0, 64),
        accountType: rule.accountType.slice(0, 32),
        startBalance: rule.startBalance,
        maxDrawdown: rule.maxDrawdown,
        dailyLossLimit: rule.dailyLossLimit,
        ddType: rule.ddType,
        maxContracts: Math.round(rule.maxContracts),
        copierPolicy: rule.copierPolicy,
        newsBlackoutMin: Math.round(rule.newsBlackoutMin),
        ...(rule.consistencyPct !== null ? { consistencyPct: rule.consistencyPct } : {}),
        minTradingDays: Math.round(rule.minTradingDays),
        ...(rule.profitTarget !== null ? { profitTarget: rule.profitTarget } : {}),
        sourceUrl: rule.sourceUrl.slice(0, 300),
        ...(rule.verifiedOn ? { verifiedOn: rule.verifiedOn } : {}),
        copierAck: rule.copierAck,
        quarantined: rule.quarantined,
        lastDiffSummary: rule.lastDiffSummary.slice(0, 400),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        maxDrawdown: rule.maxDrawdown,
        dailyLossLimit: rule.dailyLossLimit,
        maxContracts: Math.round(rule.maxContracts),
        copierPolicy: rule.copierPolicy,
        newsBlackoutMin: Math.round(rule.newsBlackoutMin),
        ...(rule.verifiedOn ? { verifiedOn: rule.verifiedOn } : {}),
        copierAck: rule.copierAck,
        quarantined: rule.quarantined,
        lastDiffSummary: rule.lastDiffSummary.slice(0, 400),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function appendAuditLogCloud(uid: string, log: AuditLogRecord): Promise<void> {
  const id = cleanId(log.id);
  const path = `users/${uid}/auditLogs/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'auditLogs', id), {
      ownerId: uid,
      category: log.category,
      summary: log.summary.slice(0, 320),
      ...(log.latencyUs !== undefined ? { latencyUs: log.latencyUs } : {}),
      ...(log.headHash ? { headHash: log.headHash.slice(0, 64) } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeUserWorkspace(
  uid: string,
  callbacks: {
    onProfile: (p: Partial<UserProfileRecord>) => void;
    onAccounts: (accounts: TradingAccount[]) => void;
    onLedger: (entries: LedgerEntryRecord[]) => void;
    onPayouts: (payouts: PayoutRecord[]) => void;
    onFirmRules: (rules: FirmRuleRecord[]) => void;
  }
): () => void {
  const unsubProfile = onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        callbacks.onProfile({
          planTier: d.planTier,
          billingCycle: d.billingCycle,
          subscriptionStatus: d.subscriptionStatus,
          acceptedTermsVersion: d.acceptedTermsVersion,
        });
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, `users/${uid}`)
  );

  const unsubAccounts = onSnapshot(
    query(collection(db, 'users', uid, 'accounts'), where('ownerId', '==', uid)),
    (snap) => {
      const list: TradingAccount[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          accountName: d.accountName,
          firm: d.firm,
          accountType: d.accountType,
          broker: d.broker,
          rules: {
            startBalance: d.startBalance,
            maxDrawdown: d.maxDrawdown,
            dailyLossLimit: d.dailyLossLimit,
            ddType: d.ddType,
            lockAtStart: d.lockAtStart,
            dailyBasis: d.dailyBasis,
          },
          state: {
            balance: d.balance,
            equity: d.equity,
            peakEquity: d.peakEquity,
            peakEodBalance: d.peakEodBalance,
            dayStartBalance: d.dayStartBalance,
          },
          maxContracts: d.maxContracts,
          copierPolicy: d.copierPolicy,
          copierAck: d.copierAck ?? true,
          newsBlackoutMin: d.newsBlackoutMin ?? 5,
          consistencyPct: d.consistencyPct ?? null,
          minTradingDays: d.minTradingDays ?? 0,
          profitTarget: d.profitTarget ?? null,
          verifiedOn: d.verifiedOn ?? null,
          multiplier: d.multiplier ?? 1,
          symbol: d.symbol ?? 'NQ',
          position: d.position ?? 0,
          avgPrice: d.avgPrice ?? 21000,
          pointValue: d.pointValue ?? 20,
          safetyPct: d.safetyPct ?? 0.85,
          status: d.status,
        };
      });
      callbacks.onAccounts(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/accounts`)
  );

  const unsubLedger = onSnapshot(
    query(collection(db, 'users', uid, 'ledger'), where('ownerId', '==', uid)),
    (snap) => {
      const list: LedgerEntryRecord[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            seq: d.seq,
            kind: d.kind,
            recordedAt: d.recordedAt,
            prevHash: d.prevHash,
            hash: d.hash,
            accountId: d.accountId,
            propFirm: d.propFirm || '',
            brokerOrderId: d.brokerOrderId || '',
            symbol: d.symbol,
            side: d.side,
            qty: d.qty,
            entryTime: d.entryTime || '',
            exitTime: d.exitTime || '',
            entryPrice: d.entryPrice ?? 0,
            exitPrice: d.exitPrice ?? 0,
            pointValue: d.pointValue ?? 20,
            marginUsed: d.marginUsed ?? 0,
            commission: d.commission ?? 0,
            fees: d.fees ?? 0,
            grossPnl: d.grossPnl ?? d.netPnl,
            netPnl: d.netPnl,
            result: d.result || 'win',
            setup: d.setup || 'Untagged',
            correctsSeq: d.correctsSeq,
            reason: d.reason,
          };
        })
        .sort((a, b) => a.seq - b.seq);
      callbacks.onLedger(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/ledger`)
  );

  const unsubPayouts = onSnapshot(
    query(collection(db, 'users', uid, 'payouts'), where('ownerId', '==', uid)),
    (snap) => {
      const list: PayoutRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          firm: d.firm,
          kind: d.kind,
          category: d.category,
          amount: d.amount,
          recordedDate: d.recordedDate,
          note: d.note || '',
        };
      });
      callbacks.onPayouts(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/payouts`)
  );

  const unsubRules = onSnapshot(
    query(collection(db, 'users', uid, 'firmRules'), where('ownerId', '==', uid)),
    (snap) => {
      const list: FirmRuleRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          firm: d.firm,
          accountType: d.accountType,
          startBalance: d.startBalance,
          maxDrawdown: d.maxDrawdown,
          dailyLossLimit: d.dailyLossLimit,
          ddType: d.ddType,
          lockAtStart: true,
          dailyBasis: 'equity',
          maxContracts: d.maxContracts,
          copierPolicy: d.copierPolicy,
          newsBlackoutMin: d.newsBlackoutMin ?? 5,
          consistencyPct: d.consistencyPct ?? null,
          minTradingDays: d.minTradingDays ?? 0,
          profitTarget: d.profitTarget ?? null,
          sourceUrl: d.sourceUrl || '',
          verifiedOn: d.verifiedOn ?? null,
          copierAck: d.copierAck ?? true,
          quarantined: d.quarantined ?? false,
          lastDiffSummary: d.lastDiffSummary || '',
        };
      });
      callbacks.onFirmRules(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/firmRules`)
  );

  return () => {
    unsubProfile();
    unsubAccounts();
    unsubLedger();
    unsubPayouts();
    unsubRules();
  };
}
