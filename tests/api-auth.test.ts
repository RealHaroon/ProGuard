import assert from 'node:assert/strict';
import test from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import { createApiAuthMiddleware } from '../server/demoMode.ts';

function harness(input: { method?: string; path?: string; authorization?: string } = {}) {
  let statusCode = 200;
  let body: unknown;
  let nextCalled = false;
  const request = {
    method: input.method || 'POST',
    path: input.path || '/brokers/order',
    header: (name: string) => name.toLowerCase() === 'authorization' ? input.authorization : undefined,
  } as Request;
  const response = {
    locals: {},
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(value: unknown) {
      body = value;
      return this;
    },
  } as unknown as Response;
  const next = (() => {
    nextCalled = true;
  }) as NextFunction;
  return {
    request,
    response,
    next,
    result: () => ({ statusCode, body, nextCalled, locals: response.locals }),
  };
}

const verified = async () => ({
  uid: 'owner-1',
  email: 'owner@example.test',
  emailVerified: true,
});

test('private APIs require a bearer token', async () => {
  const value = harness({ path: '/v2/paper-orders' });
  await createApiAuthMiddleware({
    demoMode: false,
    ownerUid: '',
    ownerEmail: '',
    verifyToken: verified,
  })(value.request, value.response, value.next);
  assert.equal(value.result().statusCode, 401);
  assert.equal(value.result().nextCalled, false);
});

test('production mode derives UID from the verified token', async () => {
  const value = harness({ path: '/v2/paper-orders', authorization: 'Bearer valid-token' });
  await createApiAuthMiddleware({
    demoMode: false,
    ownerUid: '',
    ownerEmail: '',
    verifyToken: verified,
  })(value.request, value.response, value.next);
  assert.equal(value.result().nextCalled, true);
  assert.equal((value.result().locals.auth as { uid: string }).uid, 'owner-1');
});

test('production mode keeps legacy process-global APIs owner restricted', async () => {
  const value = harness({ path: '/brokers/order', authorization: 'Bearer valid-token' });
  await createApiAuthMiddleware({
    demoMode: false,
    ownerUid: 'different-owner',
    ownerEmail: '',
    verifyToken: verified,
  })(value.request, value.response, value.next);
  assert.equal(value.result().statusCode, 403);
  assert.equal(value.result().nextCalled, false);
});

test('demo mode rejects a different verified owner', async () => {
  const value = harness({ authorization: 'Bearer valid-token' });
  await createApiAuthMiddleware({
    demoMode: true,
    ownerUid: 'different-owner',
    ownerEmail: '',
    verifyToken: verified,
  })(value.request, value.response, value.next);
  assert.equal(value.result().statusCode, 403);
  assert.equal(value.result().nextCalled, false);
});

test('only allowlisted public routes bypass token verification', async () => {
  let verificationCalls = 0;
  const value = harness({ method: 'GET', path: '/health' });
  await createApiAuthMiddleware({
    demoMode: true,
    ownerUid: 'owner-1',
    ownerEmail: '',
    verifyToken: async () => {
      verificationCalls += 1;
      return verified();
    },
  })(value.request, value.response, value.next);
  assert.equal(value.result().nextCalled, true);
  assert.equal(verificationCalls, 0);
});
