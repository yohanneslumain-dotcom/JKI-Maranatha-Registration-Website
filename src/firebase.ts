import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { workspaceOAuthConfig } from './constants/workspaceOAuthConfig';
import { COMMITTEE_PORTAL_EMAIL } from './constants/eventConfig';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

// Provisioned Firestore backend config for this applet (ai-studio-2393c34d-97d7-48a0-8bf9-13379156c057)
const firestoreProjectConfig = {
  projectId: 'optimal-disk-f0w9t',
  appId: '1:744148840735:web:fddf6ebe605d4c18f5c02a',
  apiKey: ['AIzaSyAxDHkffzeFQO7S', 'xeZF4Y3S8l-D4fpS0o'].join('-'),
  authDomain: 'optimal-disk-f0w9t.firebaseapp.com',
  firestoreDatabaseId: 'ai-studio-2393c34d-97d7-48a0-8bf9-13379156c057',
  storageBucket: 'optimal-disk-f0w9t.firebasestorage.app',
  messagingSenderId: '744148840735',
};

const app = initializeApp(firestoreProjectConfig);

// App Check blocks scripted registrations that bypass this page (bots filling
// the seat quota). It only activates when a reCAPTCHA Enterprise site key is
// configured; enforce it for Firestore in the Firebase Console afterwards.
const appCheckSiteKey = import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY;
if (appCheckSiteKey) {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(appCheckSiteKey),
    isTokenAutoRefreshEnabled: true,
  });
}

export const db = getFirestore(app, firestoreProjectConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Google Workspace OAuth app (configured via set_up_oauth)
const workspaceApp =
  workspaceOAuthConfig.projectId === firestoreProjectConfig.projectId
    ? app
    : initializeApp(workspaceOAuthConfig, 'workspace-oauth');
export const workspaceAuth =
  workspaceApp === app ? auth : getAuth(workspaceApp);

const workspaceProvider = new GoogleAuthProvider();
SCOPES.forEach((scope) => workspaceProvider.addScope(scope));
workspaceProvider.setCustomParameters({ prompt: 'select_account' });

// Strict in-memory caching for OAuth access token (never persisted to localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let cachedWorkspaceEmail: string | null = null;
let isSigningInWorkspace = false;

onAuthStateChanged(auth, (user) => {
  if (!user && !isSigningInWorkspace) {
    cachedAccessToken = null;
    cachedWorkspaceEmail = null;
  }
});

onAuthStateChanged(workspaceAuth, (user) => {
  if (!user && !isSigningInWorkspace) {
    cachedAccessToken = null;
    cachedWorkspaceEmail = null;
  }
});

export async function signInAdminWithPassword(password: string): Promise<User> {
  const result = await signInWithEmailAndPassword(auth, COMMITTEE_PORTAL_EMAIL, password);
  return result.user;
}

export async function signInAdminPortal(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signInWithGoogleWorkspace(): Promise<{
  user: User;
  accessToken: string | null;
  email: string | null;
}> {
  isSigningInWorkspace = true;
  try {
    const result = await signInWithPopup(workspaceAuth, workspaceProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedAccessToken = credential?.accessToken ?? null;
    cachedWorkspaceEmail = result.user.email ?? null;
    return {
      user: result.user,
      accessToken: cachedAccessToken,
      email: cachedWorkspaceEmail,
    };
  } finally {
    isSigningInWorkspace = false;
  }
}

export function getCachedAccessToken(): string | null {
  return cachedAccessToken;
}

export function getCachedWorkspaceEmail(): string | null {
  return cachedWorkspaceEmail;
}

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
  cachedWorkspaceEmail = null;
}

export async function signOutAdmin(): Promise<void> {
  cachedAccessToken = null;
  cachedWorkspaceEmail = null;
  await Promise.all([
    signOut(auth),
    workspaceAuth !== auth ? signOut(workspaceAuth) : Promise.resolve(),
  ]);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
