/// <reference types="vite/client" />
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

// Use a static import for the config to avoid top-level await
// If the file doesn't exist, Vite will handle it or we can use env vars
import firebaseConfigJson from '../firebase-applet-config.json';

console.log('>>> src/firebase.ts is loading...');

const firebaseConfig = {
  apiKey: firebaseConfigJson.apiKey || import.meta.env.VITE_FIREBASE_API_KEY || "placeholder-key",
  authDomain: firebaseConfigJson.authDomain || import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "placeholder-auth-domain",
  projectId: firebaseConfigJson.projectId || import.meta.env.VITE_FIREBASE_PROJECT_ID || "placeholder-project-id",
  storageBucket: firebaseConfigJson.storageBucket || import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "placeholder-storage-bucket",
  messagingSenderId: firebaseConfigJson.messagingSenderId || import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "placeholder-sender-id",
  appId: firebaseConfigJson.appId || import.meta.env.VITE_FIREBASE_APP_ID || "placeholder-app-id",
};

let app;
try {
  app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  console.log('>>> Firebase initialized successfully.');
} catch (error) {
  console.error('>>> Firebase initialization failed:', error);
  // Create a dummy app to prevent crashes
  app = initializeApp(firebaseConfig);
}

export const db = getFirestore(app, firebaseConfigJson.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
