/**
 * Normalize an Israeli phone number to E.164 (+972…).
 * Must stay in sync with parentPhoneMatches() in firestore.rules.
 *
 * Accepts 05X-XXXXXXX, 5XXXXXXXX, +9725XXXXXXXX, and 9725XXXXXXXX.
 * Returns null when the number is not a valid Israeli national number.
 */
export function toE164Israel(raw: string): string | null {
  const digits = (raw || '').replace(/[^0-9]/g, '');
  if (!digits) return null;

  let national = digits;
  if (national.startsWith('972')) {
    national = national.slice(3);
  } else if (national.startsWith('0')) {
    national = national.slice(1);
  }

  // Mobile: 05X-XXXXXXX → 9 digits starting with 5.
  if (/^5\d{8}$/.test(national)) return `+972${national}`;
  // Landline / other national numbers (8–9 digits, not starting with 0 or 1).
  if (/^[2-469]\d{7,8}$/.test(national)) return `+972${national}`;
  return null;
}

export function otpSendErrorMessage(code: string | undefined): string {
  switch (code) {
    case 'auth/invalid-phone-number':
    case 'auth/missing-phone-number':
      return 'מספר הטלפון אינו תקין.';
    case 'auth/too-many-requests':
      return 'יותר מדי ניסיונות. נסה שוב מאוחר יותר.';
    case 'auth/quota-exceeded':
      return 'חרגנו ממכסת ה-SMS. נסו שוב מאוחר יותר.';
    case 'auth/billing-not-enabled':
      return 'שליחת SMS אינה זמינה (חשוב: פרויקט Firebase חייב להיות בתוכנית Blaze).';
    case 'auth/operation-not-allowed':
      return 'אימות בטלפון אינו מופעל בפרויקט. יש להפעיל Phone ב-Firebase Authentication.';
    case 'auth/captcha-check-failed':
    case 'auth/invalid-app-credential':
      return 'אימות reCAPTCHA נכשל. רעננו את הדף ונסו שוב.';
    case 'auth/unauthorized-domain':
      return 'הדומיין אינו מורשה ב-Firebase Authentication. יש לפתוח את האתר ב-teensworks.com (בלי www).';
    case 'auth/admin-restricted-operation':
      return 'שליחת SMS לאזור זה חסומה במדיניות האזורים של Firebase.';
    case 'auth/network-request-failed':
      return 'שגיאת רשת. בדקו את החיבור ונסו שוב.';
    default:
      return 'שגיאה בשליחת קוד האימות. נסה שוב.';
  }
}

/** Prefer the apex host: www.teensworks.com currently 301s to a broken URL. */
export function approvalBaseUrl(): string {
  if (typeof window === 'undefined') return 'https://teensworks.com';
  const origin = window.location.origin;
  if (/^https:\/\/(www\.)?teensworks\.com$/i.test(origin)) {
    return 'https://teensworks.com';
  }
  return origin;
}
