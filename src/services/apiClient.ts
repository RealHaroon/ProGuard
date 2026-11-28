import { auth } from '../firebase';

function isSameOriginApi(input: RequestInfo | URL): boolean {
  if (typeof input === 'string') return input.startsWith('/api/');
  if (input instanceof URL) return input.origin === window.location.origin && input.pathname.startsWith('/api/');
  return new URL(input.url, window.location.href).origin === window.location.origin
    && new URL(input.url, window.location.href).pathname.startsWith('/api/');
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  if (!isSameOriginApi(input)) return fetch(input, init);
  await auth.authStateReady();
  const token = await auth.currentUser?.getIdToken();
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
