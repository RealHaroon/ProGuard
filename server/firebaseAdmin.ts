export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface FirebaseAdminRuntime {
  auth: {
    verifyIdToken(token: string, checkRevoked?: boolean): Promise<{
      uid: string;
      email?: string;
      email_verified?: boolean;
    }>;
  };
  firestore: {
    doc(path: string): any;
    collection(path: string): any;
    collectionGroup(collectionId: string): any;
    runTransaction<T>(handler: (transaction: any) => Promise<T>): Promise<T>;
  };
}

let runtimePromise: Promise<FirebaseAdminRuntime> | null = null;

async function initializeFirebaseAdmin(): Promise<FirebaseAdminRuntime> {
  const [{ applicationDefault, cert, getApp, getApps, initializeApp }, { getAuth }, { getFirestore }] =
    await Promise.all([
      import('firebase-admin/app'),
      import('firebase-admin/auth'),
      import('firebase-admin/firestore'),
    ]);

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const emulatorMode = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  const app = getApps().length > 0
    ? getApp()
    : initializeApp({
        ...(projectId ? { projectId } : {}),
        ...(!emulatorMode
          ? {
              credential: serviceAccountJson
                ? cert(JSON.parse(serviceAccountJson))
                : applicationDefault(),
            }
          : {}),
      });

  return { auth: getAuth(app), firestore: getFirestore(app) };
}

async function getRuntime(): Promise<FirebaseAdminRuntime> {
  if (!runtimePromise) {
    runtimePromise = initializeFirebaseAdmin().catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

export async function verifyFirebaseAdminToken(token: string): Promise<VerifiedFirebaseUser> {
  const { auth } = await getRuntime();
  const decoded = await auth.verifyIdToken(token, true);
  if (!decoded.uid || decoded.uid.length > 128 || decoded.email_verified !== true) {
    throw new Error('A verified Firebase identity is required.');
  }
  return {
    uid: decoded.uid,
    email: decoded.email || '',
    emailVerified: true,
  };
}

export async function getAdminFirestore(): Promise<FirebaseAdminRuntime['firestore']> {
  return (await getRuntime()).firestore;
}
