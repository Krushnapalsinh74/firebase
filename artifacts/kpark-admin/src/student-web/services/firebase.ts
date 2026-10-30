import { auth } from '@/lib/firebase';
import {
  signInWithPhoneNumber,
  RecaptchaVerifier,
  type ConfirmationResult,
} from 'firebase/auth';

export { auth as firebaseAuth };

/** Send SMS OTP via Firebase Phone Auth. Returns a ConfirmationResult. */
export async function sendFirebasePhoneOtp(
  phoneNumber: string, // E.164 format e.g. +919876543210
): Promise<ConfirmationResult> {
  if (!auth) {
    throw new Error('Firebase Auth is not initialized');
  }

  // 1. Clear any old, stale ReCAPTCHA instance
  if ((window as any).recaptchaVerifier) {
    try {
      (window as any).recaptchaVerifier.clear();
    } catch (e) { }
    (window as any).recaptchaVerifier = undefined;
  }

  // 2. Safely create or find the container
  let el = document.getElementById('recaptcha-container');
  if (!el) {
    el = document.createElement('div');
    el.id = 'recaptcha-container';
    document.body.appendChild(el);
  }

  // 3. Initialize a fresh verifier attached directly to the DOM element
  (window as any).recaptchaVerifier = new RecaptchaVerifier(auth, el, {
    size: 'invisible',
  });

  const verifier = (window as any).recaptchaVerifier;

  const confirmationResult = await signInWithPhoneNumber(
    auth,
    phoneNumber,
    verifier
  );
  return confirmationResult;
}

/** Verify the OTP entered by the user. Returns Firebase User or throws. */
export async function verifyFirebasePhoneOtp(
  confirmationResult: ConfirmationResult,
  otp: string,
) {
  const result = await confirmationResult.confirm(otp);
  return result.user;
}
