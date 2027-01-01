import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyBt9MxXbPEr4B_yeG7t-zLRathleaoIfls',
  authDomain: 'casamento-eb2d1.firebaseapp.com',
  projectId: 'casamento-eb2d1',
  storageBucket: 'casamento-eb2d1.firebasestorage.app',
  messagingSenderId: '346853243588',
  appId: '1:346853243588:web:1713a9478160e53de62791',
  measurementId: 'G-23JMHK1XLE',
};

export const SUPER_ADMIN_EMAIL = 'abneroliveira19072004@gmail.com';

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
});

/**
 * Formats and logs structured Firestore diagnostic metadata without throwing.
 * @param {unknown} error
 * @param {string} operationType
 * @param {string} path
 */
export function logFirestoreError(error, operationType, path) {
  const user = auth.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: user?.uid ?? null,
      email: user?.email ?? null,
      emailVerified: Boolean(user?.emailVerified),
      isAnonymous: Boolean(user?.isAnonymous),
      tenantId: user?.tenantId ?? null,
      providerInfo: (user?.providerData || []).map((provider) => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL,
      })),
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

/**
 * Formats and logs structured Firestore diagnostic metadata before rethrowing.
 * @param {unknown} error
 * @param {string} operationType
 * @param {string} path
 */
export function handleFirestoreError(error, operationType, path) {
  const errInfo = logFirestoreError(error, operationType, path);
  throw new Error(JSON.stringify(errInfo));
}

function isCrossOriginIframe() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Opens Google Sign-In strictly via popup (never redirect).
 * Normalizes 127.0.0.1 to localhost before starting the popup flow.
 */
export async function signInWithGoogle() {
  if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
    const nextUrl = window.location.href.replace('://127.0.0.1', '://localhost');
    window.location.replace(nextUrl);
    return { user: null, errorCode: 'redirecting-localhost', standaloneUrl: null };
  }

  const standaloneUrl = typeof window !== 'undefined' ? window.location.href : null;
  const inIframe = typeof window !== 'undefined' ? isCrossOriginIframe() : false;

  try {
    const cred = await signInWithPopup(auth, googleProvider);
    return { user: cred.user, errorCode: null, standaloneUrl: null };
  } catch (err) {
    const rawCode = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    let errorCode = rawCode || 'auth/unknown';
    if (
      inIframe &&
      (errorCode === 'auth/popup-blocked' ||
        errorCode === 'auth/popup-closed-by-user' ||
        errorCode === 'auth/cancelled-popup-request' ||
        errorCode === 'auth/unauthorized-domain' ||
        errorCode === 'auth/unknown')
    ) {
      errorCode = rawCode || 'auth/iframe-popup-failed';
    }
    return { user: null, errorCode, standaloneUrl };
  }
}

/**
 * Normalizes person names for diacritic-insensitive, punctuation-insensitive,
 * case-insensitive matching.
 * @param {string} value
 * @returns {string}
 */
export function normalizePersonName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Keeps only numeric digits from a phone string.
 * @param {string} value
 * @returns {string}
 */
export function normalizePhoneDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

/**
 * Formats a Firestore Timestamp, Date, or date-like value as "dd/mm/aaaa às HH:mm".
 * @param {any} ts
 * @returns {string}
 */
export function formatDateTimePtBr(ts) {
  if (!ts) return '—';
  let date = null;
  if (typeof ts.toDate === 'function') {
    date = ts.toDate();
  } else if (ts instanceof Date) {
    date = ts;
  } else if (typeof ts === 'string' || typeof ts === 'number') {
    const parsed = new Date(ts);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }
  if (!date || Number.isNaN(date.getTime())) return '—';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = String(date.getFullYear());
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} às ${hh}:${min}`;
}

export {
  onAuthStateChanged,
  signOut,
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
};
