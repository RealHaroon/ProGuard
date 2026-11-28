import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { DEMO_MODE } from '../config/runtime.ts';
import type {
  FirmRuleRecord,
  LedgerEntryRecord,
  PayoutRecord,
  TradingAccount,
  UserProfileRecord,
} from '../engine/types.ts';
import { auth, type ConnectionState, testConnection } from '../firebase';
import {
  ensureDemoWorkspaceSeed,
  ensureUserProfile,
  subscribeUserWorkspace,
} from '../services/firestoreSync';

interface WorkspaceCallbacks {
  onIdentity: (user: User) => void;
  onProfile: (profile: Partial<UserProfileRecord>) => void;
  onAccounts: (accounts: TradingAccount[]) => void;
  onLedger: (entries: LedgerEntryRecord[]) => void;
  onPayouts: (payouts: PayoutRecord[]) => void;
  onFirmRules: (rules: FirmRuleRecord[]) => void;
}

export function useOwnerWorkspace(callbacks: WorkspaceCallbacks): User | null {
  const [user, setUser] = useState<User | null>(null);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  useEffect(() => {
    let unsubscribeWorkspace: (() => void) | null = null;
    let authGeneration = 0;
    const unsubscribeAuth = onAuthStateChanged(auth, async (nextUser) => {
      const generation = ++authGeneration;
      setUser(nextUser);
      unsubscribeWorkspace?.();
      unsubscribeWorkspace = null;
      if (!nextUser?.emailVerified) return;

      callbacksRef.current.onIdentity(nextUser);
      await ensureUserProfile(
        nextUser.uid,
        nextUser.email || 'trader@proguard.app',
        nextUser.displayName || 'ProGuard Trader'
      );
      if (DEMO_MODE) await ensureDemoWorkspaceSeed(nextUser.uid);
      if (generation !== authGeneration) return;
      unsubscribeWorkspace = subscribeUserWorkspace(nextUser.uid, {
        onProfile: (value) => callbacksRef.current.onProfile(value),
        onAccounts: (value) => callbacksRef.current.onAccounts(value),
        onLedger: (value) => callbacksRef.current.onLedger(value),
        onPayouts: (value) => callbacksRef.current.onPayouts(value),
        onFirmRules: (value) => callbacksRef.current.onFirmRules(value),
      });
    });
    return () => {
      authGeneration += 1;
      unsubscribeAuth();
      unsubscribeWorkspace?.();
    };
  }, []);

  return user;
}

export function useFirestoreConnection(): ConnectionState {
  const [state, setState] = useState<ConnectionState>('checking');
  useEffect(() => {
    let active = true;
    void testConnection().then((nextState) => {
      if (active) setState(nextState);
    });
    return () => {
      active = false;
    };
  }, []);
  return state;
}
