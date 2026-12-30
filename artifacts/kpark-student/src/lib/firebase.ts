import { initializeApp, getApps } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyDpUmL0FJseGKE07gEUa5sk0ekxXkAVnhk",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "kpark-edu.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "kpark-edu",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "kpark-edu.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "1027948040827",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:1027948040827:web:7078cfe5d56dea648c48de",
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "G-PQEQVXF3NZ",
};

export const firebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
export const auth = getAuth(firebaseApp);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });
