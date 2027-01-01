export interface QuestionLangMeta {
  code: string;
  label: string;
  native: string;
  badgeCls: string;
}

export const ADMIN_LANG_OPTIONS: { value: string; label: string; native: string }[] = [
  { value: 'en', label: 'English', native: 'English' },
  { value: 'gu', label: 'Gujarati', native: 'ગુજરાતી' },
  { value: 'hi', label: 'Hindi', native: 'हिन्दी' },
  { value: 'mr', label: 'Marathi', native: 'मराठी' },
  { value: 'ta', label: 'Tamil', native: 'தமிழ்' },
  { value: 'te', label: 'Telugu', native: 'తెలుగు' },
  { value: 'bn', label: 'Bengali', native: 'বাংলা' },
  { value: 'kn', label: 'Kannada', native: 'ಕನ್ನಡ' },
  { value: 'ml', label: 'Malayalam', native: 'മലയാളം' },
  { value: 'pa', label: 'Punjabi', native: 'ਪੰਜਾਬੀ' },
  { value: 'ur', label: 'Urdu', native: 'اردو' },
  { value: 'fr', label: 'French', native: 'Français' },
  { value: 'de', label: 'German', native: 'Deutsch' },
  { value: 'es', label: 'Spanish', native: 'Español' },
  { value: 'ar', label: 'Arabic', native: 'العربية' },
  { value: 'zh', label: 'Chinese (Simplified)', native: '中文' },
  { value: 'ja', label: 'Japanese', native: '日本語' },
  { value: 'ko', label: 'Korean', native: '한국어' },
];

export function detectQuestionLang(q: { question?: string; detectedLanguage?: string | null }): QuestionLangMeta {
  const s = String(q?.question || '');
  let code = '';
  if (/[\u0A80-\u0AFF]/.test(s)) code = 'gu';
  else if (/[\u0900-\u097F]/.test(s)) code = 'hi';
  else if (/[\u0980-\u09FF]/.test(s)) code = 'bn';
  else if (/[\u0B80-\u0BFF]/.test(s)) code = 'ta';
  else if (/[\u0C00-\u0C7F]/.test(s)) code = 'te';
  else if (/[\u0C80-\u0CFF]/.test(s)) code = 'kn';
  else if (/[\u0D00-\u0D7F]/.test(s)) code = 'ml';
  else if (/[\u0A00-\u0A7F]/.test(s)) code = 'pa';
  else if (/[\u0600-\u06FF]/.test(s)) code = 'ur';
  else {
    const hint = String(q?.detectedLanguage || '').trim().toLowerCase();
    code = hint && hint.length <= 5 ? hint : 'en';
  }

  const found = ADMIN_LANG_OPTIONS.find((l) => l.value === code);
  const label = found?.label ?? code.toUpperCase();
  const native = found?.native ?? label;
  const badgeCls =
    code === 'en'
      ? 'bg-slate-100 text-slate-700 border-slate-300'
      : 'bg-violet-500/10 text-violet-700 border-violet-500/30';

  return { code, label, native, badgeCls };
}
