import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createAlertDeliveryMessage } from './server/domain/alertOutbox.ts';
import { FirebaseAlertOutboxRepository } from './server/repositories/firebaseAlertOutboxRepository.ts';
import { PaperOrderService } from './server/services/paperOrderService.ts';
import { PaperOrderReconciliationWorker } from './server/services/paperOrderReconciliationWorker.ts';
import { FirebaseOrderRepository } from './server/repositories/firebaseOrderRepository.ts';
import { FirebaseOrderOutboxRepository } from './server/repositories/firebaseOrderOutboxRepository.ts';
import { AlertDeliveryWorker } from './server/services/alertDeliveryWorker.ts';
import { after, before, test } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = 'proguard-rules-test';
const OWNER = 'owner_1';
const OTHER = 'other_1';
let environment: RulesTestEnvironment;

const auth = (uid: string, verified = true) =>
  environment.authenticatedContext(uid, { email_verified: verified }).firestore();

const account = (ownerId = OWNER) => ({
  ownerId,
  accountName: 'Demo 50K',
  firm: 'Demo Firm',
  accountType: 'Evaluation',
  broker: 'Simulated',
  startBalance: 50_000,
  balance: 50_000,
  equity: 50_000,
  peakEquity: 50_000,
  peakEodBalance: 50_000,
  dayStartBalance: 50_000,
  maxDrawdown: 2_500,
  dailyLossLimit: 1_000,
  ddType: 'trailing_eod',
  lockAtStart: true,
  dailyBasis: 'equity',
  maxContracts: 5,
  copierPolicy: 'allowed',
  status: 'protected',
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
});

async function seed(path: string, data: Record<string, unknown>) {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), path), data);
  });
}

before(async () => {
  environment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: await readFile('firestore.rules', 'utf8') },
  });
  await seed(`users/${OWNER}/accounts/seed`, { ...account(), createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
  await seed(`users/${OWNER}/ledger/seed`, {
    ownerId: OWNER,
    seq: 0,
    kind: 'trade',
    recordedAt: Date.now(),
    prevHash: '0'.repeat(64),
    hash: '1'.repeat(64),
    accountId: 'Demo 50K',
    symbol: 'MNQ',
    side: 'long',
    qty: 1,
    netPnl: 25,
    createdAt: Timestamp.now(),
  });
  await seed(`users/${OWNER}/auditLogs/seed`, {
    ownerId: OWNER,
    category: 'flatten',
    summary: 'Seed audit record',
    createdAt: Timestamp.now(),
  });
});

after(async () => environment.cleanup());

test('a fresh alert worker recovers only the unconfirmed channel after lease expiry', async (t) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Run with npm run test:rules');
  const owner = `alert-${randomUUID()}`;
  function connect() {
    const app = initializeApp({ projectId: PROJECT_ID }, randomUUID());
    t.after(() => deleteApp(app));
    return getFirestore(app);
  }
  const db = connect();
  const first = new FirebaseAlertOutboxRepository(db);
  const second = new FirebaseAlertOutboxRepository(connect());
  const start = new Date('2026-12-04T12:00:00Z');
  const leaseMs = 30_000;
  const job = createAlertDeliveryMessage({
    ownerUid: owner, idempotencyKey: 'alert-recovery-test', configurationVersion: 1,
    request: { severity: 'warning', accountName: 'Paper', message: 'Recovery drill', escalationStage: null },
    channels: ['webhook', 'telegram'], timestamp: start.toISOString(),
  });
  await Promise.all([first.enqueue(job), second.enqueue(job)]);
  const stored = await db.collection(`users/${owner}/alertOutbox`).get();
  assert.equal(stored.size, 1);
  const foreignRef = doc(auth(OTHER), stored.docs[0].ref.path);
  await assertFails(getDoc(foreignRef));
  await assertFails(updateDoc(foreignRef, { status: 'PROCESSING', attempts: 1 }));
  assert.equal(await second.find(OTHER, job.id), null);
  assert.equal(await second.claim(OTHER, job.id, start, leaseMs), null);

  const claims = await Promise.all([first, second].map(repo => repo.claim(owner, job.id, start, leaseMs)));
  assert.equal(claims.filter(Boolean).length, 1);
  const winner = claims[0] ?? claims[1];
  assert.ok(winner);
  assert.equal(winner.attempts, 1);
  // Leave the job exactly where a crash after the webhook checkpoint would leave it.
  await first.recordChannelResult(winner, 'webhook', start);
  const recovered = new FirebaseAlertOutboxRepository(connect());
  let now = new Date(start.getTime() + leaseMs - 1);
  const sends: string[] = [];
  const worker = new AlertDeliveryWorker(recovered, {
    async send(_job, channel) { sends.push(channel); },
  }, () => now);
  assert.equal(await worker.process(owner, job.id), null);
  now = new Date(start.getTime() + leaseMs);
  assert.ok((await recovered.listDue(now, 100)).some(item => item.ownerUid === owner && item.messageId === job.id));
  await worker.process(owner, job.id);
  const final = await first.find(owner, job.id);
  assert.equal(final?.status, 'COMPLETED');
  assert.equal(final?.attempts, 2);
  assert.deepEqual(final?.deliveredChannels, ['webhook', 'telegram']);
  assert.equal(await worker.process(owner, job.id), null);
  assert.deepEqual(sends, ['telegram']);
});

test('a paper fill survives reconnect and a repeated submission leaves one position update', async (t) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Run with npm run test:rules');
  const owner = `paper-${randomUUID()}`;
  const path = `users/${owner}/accounts/sim`;
  await seed(path, { ...account(owner), symbol: 'MNQ', pointValue: 2, position: 0 });
  const app = initializeApp({ projectId: PROJECT_ID }, randomUUID());
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const orders = new FirebaseOrderRepository(db);
  const service = new PaperOrderService(orders);
  const nowMs = Date.now();
  const input = {
    ownerUid: owner, accountId: 'sim', idempotencyKey: 'reconnect-order', symbol: 'MNQ',
    side: 'buy' as const, quantity: 2, requestedPrice: 21000, quotePrice: 21000,
    quoteTimestampMs: nowMs, nowMs, maxQuantity: 5, maxQuoteAgeMs: 2000,
    maxPriceDeviationBps: 10, killSwitchLocked: false, sessionOpen: true,
  };
  const submitted = await service.receive(input);
  const worker = new PaperOrderReconciliationWorker(orders, new FirebaseOrderOutboxRepository(db));
  assert.equal((await worker.process(owner, `execute:${submitted.id}`))?.state, 'FILLED');
  const fresh = new FirebaseOrderRepository(db);
  const retried = await new PaperOrderService(fresh).receive(input);
  assert.equal(retried.id, submitted.id);
  assert.equal(retried.state, 'FILLED');
  assert.deepEqual((await fresh.recentOrders(owner)).map(order => order.id), [submitted.id]);
  const snapshot = await assertSucceeds(getDoc(doc(auth(owner), path)));
  assert.equal(snapshot.data()?.position, 2);
  assert.equal(snapshot.data()?.financialVersion, 1);
  const competing = await Promise.all(['order-a', 'order-b'].map(idempotencyKey =>
    service.receive({ ...input, idempotencyKey })
  ));
  const outcomes = await Promise.all(competing.map(order => worker.process(owner, `execute:${order.id}`)));
  assert.deepEqual(outcomes.map(order => order?.state).sort(), ['FILLED', 'REJECTED']);
  const afterRace = await getDoc(doc(auth(owner), path));
  assert.equal(afterRace.data()?.position, 4);
  assert.equal(afterRace.data()?.financialVersion, 2);
  await assertFails(getDoc(doc(auth(OTHER), path)));
});

test('verified owner can read but cannot directly create an account', async () => {
  const db = auth(OWNER);
  const ref = doc(db, `users/${OWNER}/accounts/positive`);
  await assertFails(setDoc(ref, account()));
  await assertSucceeds(getDoc(doc(db, `users/${OWNER}/accounts/seed`)));
});

test('1. unauthenticated account reads are denied', async () => {
  const db = environment.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, `users/${OWNER}/accounts/seed`)));
});

test('2. cross-user account reads are denied', async () => {
  await assertFails(getDoc(doc(auth(OTHER), `users/${OWNER}/accounts/seed`)));
});

test('3. unverified owners cannot create accounts', async () => {
  await assertFails(setDoc(doc(auth(OWNER, false), `users/${OWNER}/accounts/unverified`), account()));
});

test('4. ownerId spoofing is denied', async () => {
  await assertFails(setDoc(doc(auth(OWNER), `users/${OWNER}/accounts/spoofed`), account(OTHER)));
});

test('5. shadow profile fields are denied', async () => {
  await assertFails(setDoc(doc(auth(OWNER), `users/${OWNER}`), {
    uid: OWNER,
    email: 'owner@example.test',
    displayName: 'Owner',
    planTier: 'free',
    billingCycle: 'monthly',
    subscriptionStatus: 'active',
    isAdmin: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
});

test('client profile creation is restricted to the free entitlement', async () => {
  const uid = 'billing_owner_a';
  await assertFails(setDoc(doc(auth(uid), `users/${uid}`), {
    uid,
    email: 'billing-a@example.test',
    displayName: 'Billing Owner A',
    planTier: 'funded_pro',
    billingCycle: 'monthly',
    subscriptionStatus: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
});

test('client cannot elevate plan fields after valid profile creation', async () => {
  const uid = 'billing_owner_b';
  const ref = doc(auth(uid), `users/${uid}`);
  await assertSucceeds(setDoc(ref, {
    uid,
    email: 'billing-b@example.test',
    displayName: 'Billing Owner B',
    planTier: 'free',
    billingCycle: 'monthly',
    subscriptionStatus: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(ref, {
    planTier: 'desk',
    subscriptionStatus: 'active',
    updatedAt: serverTimestamp(),
  }));
});

test('6. poisoned document IDs are denied', async () => {
  await assertFails(setDoc(doc(auth(OWNER), `users/${OWNER}/accounts/bad$id..`), account()));
});

test('7. ledger updates are denied', async () => {
  await assertFails(updateDoc(doc(auth(OWNER), `users/${OWNER}/ledger/seed`), { netPnl: 1_000_000 }));
});

test('8. ledger deletion is denied', async () => {
  await assertFails(deleteDoc(doc(auth(OWNER), `users/${OWNER}/ledger/seed`)));
});

test('9. audit-log mutation is denied', async () => {
  const ref = doc(auth(OWNER), `users/${OWNER}/auditLogs/seed`);
  await assertFails(updateDoc(ref, { summary: 'Rewritten' }));
  await assertFails(deleteDoc(ref));
});

test('10. forged creation timestamps are denied', async () => {
  await assertFails(setDoc(doc(auth(OWNER), `users/${OWNER}/payouts/backdated`), {
    ownerId: OWNER,
    firm: 'Demo Firm',
    kind: 'payout',
    category: 'Performance',
    amount: 500,
    recordedDate: '2026-11-28',
    createdAt: Timestamp.fromMillis(1),
  }));
});

test('11. oversized share scopes are denied', async () => {
  await assertFails(setDoc(doc(auth(OWNER), `users/${OWNER}/shareLinks/oversized`), {
    ownerId: OWNER,
    tokenHash: '1234567890abcdef',
    label: 'Oversized',
    scopes: Array.from({ length: 10 }, (_, index) => `scope-${index}`),
    expiresAt: Date.now() + 60_000,
    revoked: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
});

test('12. cross-user ledger queries are denied', async () => {
  await assertFails(getDocs(collection(auth(OTHER), `users/${OWNER}/ledger`)));
});

test('server paper positions and fills are inaccessible to clients', async () => {
  const db = auth(OWNER);
  const position = doc(db, `users/${OWNER}/paperPositions/position-1`);
  const fill = doc(db, `users/${OWNER}/paperFills/fill-1`);
  await assertFails(getDoc(position));
  await assertFails(setDoc(position, { ownerUid: OWNER, quantity: 100 }));
  await assertFails(getDoc(fill));
  await assertFails(setDoc(fill, { ownerUid: OWNER, orderId: 'forged' }));
});

test('server billing entitlements and webhook receipts are inaccessible to clients', async () => {
  const db = auth(OWNER);
  const entitlement = doc(db, `users/${OWNER}/billing/entitlement`);
  const checkout = doc(db, `users/${OWNER}/billingCheckout/current`);
  const receipt = doc(db, 'stripeWebhookEvents/forged-event');
  await assertFails(getDoc(entitlement));
  await assertFails(setDoc(entitlement, { ownerUid: OWNER, planTier: 'desk' }));
  await assertFails(getDoc(checkout));
  await assertFails(setDoc(checkout, { ownerUid: OWNER, status: 'completed' }));
  await assertFails(getDoc(receipt));
  await assertFails(setDoc(receipt, { eventId: 'evt_forged' }));
});

test('tenant runtime snapshots and distributed leases are server-only', async () => {
  const db = auth(OWNER);
  const runtime = doc(db, `users/${OWNER}/runtime/tenant`);
  const lease = doc(db, `users/${OWNER}/runtimeLeases/safety-sweep`);
  await assertFails(getDoc(runtime));
  await assertFails(setDoc(runtime, { ownerUid: OWNER, brokerRecovery: {} }));
  await assertFails(getDoc(lease));
  await assertFails(setDoc(lease, { ownerUid: OWNER, holderId: 'forged' }));
});

test('immutable audit entries and chain heads are server-only', async () => {
  const db = auth(OWNER);
  const entry = doc(db, `users/${OWNER}/immutableAudit/0000000000000000`);
  const head = doc(db, `users/${OWNER}/auditChain/head`);
  await assertFails(getDoc(entry));
  await assertFails(setDoc(entry, { ownerUid: OWNER, seq: 0, hash: '0'.repeat(64) }));
  await assertFails(getDoc(head));
  await assertFails(setDoc(head, { ownerUid: OWNER, totalCount: 0, headHash: '0'.repeat(64) }));
});

test('alert delivery outbox records are server-only', async () => {
  const db = auth(OWNER);
  const message = doc(db, `users/${OWNER}/alertOutbox/forged-message`);
  await assertFails(getDoc(message));
  await assertFails(setDoc(message, {
    ownerUid: OWNER,
    status: 'COMPLETED',
    deliveredChannels: ['twilioSms'],
  }));
});
