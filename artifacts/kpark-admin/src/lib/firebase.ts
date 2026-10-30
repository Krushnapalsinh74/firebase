// Import the functions you need from the SDKs you need
import { initializeApp, getApps } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
import { getAuth, GoogleAuthProvider } from "firebase/auth";

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyDpUmL0FJseGKE07gEUa5sk0ekxXkAVnhk',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'kpark-edu.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'kpark-edu',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'kpark-edu.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '1027948040827',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:1027948040827:web:7078cfe5d56dea648c48de',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-PQEQVXF3NZ'
};

// Initialize Firebase only once
export const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

// Initialize Auth & Provider
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

// Initialize Analytics if Firebase was successfully initialized and measurementId is present
export const analytics = typeof window !== 'undefined' && firebaseConfig.measurementId ? getAnalytics(app) : null;
