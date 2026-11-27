// Verification suite specification for ProGuard Firestore security rules.
// Validates the Dirty Dozen invariants documented in security_spec.md.

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated read on /users/{uid}/accounts', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Cross-user read on /users/other/accounts', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Unverified email write on /users/{uid}/accounts', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'OwnerId spoofing on TradingAccount create', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Shadow field isAdmin on UserProfile create', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Invalid characters in document ID', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Ledger entry mutation (update)', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Ledger entry deletion', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'AuditLog mutation (update/delete)', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Forged non-server createdAt timestamp', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'ShareLink scopes array > 5 items', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Cross-user list query on /users/other/ledger', expected: 'PERMISSION_DENIED' },
] as const;
