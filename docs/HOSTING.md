# Hosting the Single-User Demo

The container definition runs ProGuard with Node.js 24 in production mode. It preserves the Phase 1 safety boundary; it is not a live-trading deployment.

## Required Configuration

Set these secrets in the hosting platform rather than baking them into the image:

```dotenv
PROGUARD_DEMO_MODE=true
VITE_PROGUARD_DEMO_MODE=true
PROGUARD_OWNER_UID=<verified Firebase UID>
FIREBASE_PROJECT_ID=<Firebase project ID>
TRADINGVIEW_WEBHOOK_SECRET=<at least 32 random characters>
GEMINI_API_KEY=<optional>
```

The `VITE_` value is compiled into the client during `npm run build`; provide it as a build-time variable. Keep the server flag enabled at runtime as the authoritative execution control.

## Build and Run

```bash
docker build --build-arg VITE_PROGUARD_DEMO_MODE=true -t proguard-demo .
docker run --rm -p 3000:3000 --env-file .env.local proguard-demo
curl http://localhost:3000/api/health
```

Terminate TLS at the hosting platform. Mount persistent storage for `.proguard-server-state.json` only if demo audit and template state must survive container replacement. Firestore remains authoritative for owner workspace data.

Before publishing an image, run `npm run lint`, `npm run test:core`, `npm run test:rules`, and `npm run build` in CI.
