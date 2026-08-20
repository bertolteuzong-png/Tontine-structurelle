// Shared Firebase Admin initialization for all serverless functions in /api.
// This runs on Vercel's servers only -- never in the browser -- so it's the
// one place allowed to hold real credentials (via environment variables).
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { getAuth } from 'firebase-admin/auth';

function getAdminApp() {
  if (getApps().length) return getApps()[0];
  return initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      // Vercel's env var UI stores newlines as literal "\n" -- convert them
      // back to real line breaks or the private key won't parse.
      privateKey: (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
    }),
  });
}

const app = getAdminApp();
export const adminDb = getFirestore(app);
export const adminMessaging = getMessaging(app);
export const adminAuth = getAuth(app);
