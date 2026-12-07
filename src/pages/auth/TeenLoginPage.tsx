import React, { useState, useEffect } from 'react';
import { UserIcon, GoogleIcon, PencilIcon } from '@/components/icons';
import { auth, db, storage } from '@/firebase';
import {
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    GoogleAuthProvider,
    signInWithPopup,
    sendEmailVerification,
    sendPasswordResetEmail,
    deleteUser,
} from 'firebase/auth';
import { doc, setDoc, getDoc, collection, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import LegalModal from '@/components/LegalModal';
import { isYouthAge, YOUTH_AGE_ERROR, TERMS_VERSION, dobBounds } from '@/utils/age';

const DOB = dobBounds();

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MIN_PASSWORD_LENGTH = 8;

interface TeenLoginPageProps {
    onBack?: () => void;
}

const TeenLoginPage: React.FC<TeenLoginPageProps> = ({ onBack }) => {
    const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [fullName, setFullName] = useState('');
    const [birthDate, setBirthDate] = useState('');
    const [profileImage, setProfileImage] = useState<File | null>(null);
    const [imagePreview, setImagePreview] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isGoogleLoading, setIsGoogleLoading] = useState(false);
    const [parentName, setParentName] = useState('');
    const [parentEmail, setParentEmail] = useState('');
    const [parentPhone, setParentPhone] = useState('');
    const [acceptedTerms, setAcceptedTerms] = useState(false);
    const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);
    const [isForgotPassword, setIsForgotPassword] = useState(false);
    const [resetEmail, setResetEmail] = useState('');
    const [resetSuccess, setResetSuccess] = useState('');

    useEffect(() => {
        return () => {
            if (imagePreview?.startsWith('blob:')) URL.revokeObjectURL(imagePreview);
        };
    }, [imagePreview]);

    const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            if (file.size > MAX_IMAGE_SIZE) {
                setError(`התמונה גדולה מדי. מקסימום ${MAX_IMAGE_SIZE / 1024 / 1024}MB.`);
                return;
            }
            if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
                setError('רק קבצי JPEG, PNG או WebP מותרים.');
                return;
            }
            if (imagePreview?.startsWith('blob:')) URL.revokeObjectURL(imagePreview);
            setProfileImage(file);
            setImagePreview(URL.createObjectURL(file));
            setError('');
        }
    };

    const validateYouthCompliance = (): string | null => {
        if (!birthDate) return 'נא למלא תאריך לידה.';
        if (!isYouthAge(birthDate)) return YOUTH_AGE_ERROR;
        if (!parentName.trim() || !parentEmail.trim() || !parentPhone.trim()) {
            return 'נא למלא שם, אימייל וטלפון של הורה / אפוטרופוס.';
        }
        if (!acceptedTerms) {
            return 'יש לאשר את תקנון השימוש ומדיניות הפרטיות.';
        }
        return null;
    };

    const buildParentalApproval = async (teenUid: string, teenName: string, teenEmail: string | null) => {
        const approvalRef = doc(collection(db, 'parentalApprovals'));
        await setDoc(approvalRef, {
            token: approvalRef.id,
            teenUid,
            teenName,
            teenEmail,
            parentName: parentName.trim(),
            parentEmail: parentEmail.trim(),
            parentPhone: parentPhone.trim(),
            status: 'pending',
            createdAt: serverTimestamp(),
        });
    };

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        if (!email.trim() || !password.trim()) {
            setError('נא למלא אימייל וסיסמה.');
            return;
        }
        setIsLoading(true);
        try {
            const credential = await signInWithEmailAndPassword(auth, email, password);
            const userDoc = await getDoc(doc(db, 'users', credential.user.uid));
            const role = userDoc.exists() ? userDoc.data()?.role : null;
            // Age/parent gates apply only to teens. Let admin through so AuthContext
            // can route to the admin dashboard; send other roles back to their login.
            if (role === 'employer') {
                await auth.signOut();
                setError('חשבון זה רשום כמעסיק. יש להיכנס ממסך המעסיקים.');
                return;
            }
            if (role && role !== 'teen' && role !== 'admin') {
                await auth.signOut();
                setError('חשבון זה רשום כתפקיד אחר.');
                return;
            }
        } catch (err: any) {
            if (err.code === 'auth/too-many-requests') {
                setError('יותר מדי ניסיונות. נסה שוב מאוחר יותר.');
            } else {
                setError('אימייל או סיסמה שגויים.');
            }
        } finally {
            setIsLoading(false);
        }
    };

    const handleSignup = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        if (!fullName.trim() || !email.trim() || !password.trim()) {
            setError('נא למלא את כל השדות.');
            return;
        }
        if (password.length < MIN_PASSWORD_LENGTH) {
            setError(`הסיסמה חייבת להכיל לפחות ${MIN_PASSWORD_LENGTH} תווים.`);
            return;
        }
        if (password !== confirmPassword) {
            setError('הסיסמאות אינן תואמות.');
            return;
        }
        const complianceError = validateYouthCompliance();
        if (complianceError) {
            setError(complianceError);
            return;
        }
        setIsLoading(true);
        try {
            const userCredential = await createUserWithEmailAndPassword(auth, email, password);
            const user = userCredential.user;

            await sendEmailVerification(user);

            let profileImageUrl = '';
            if (profileImage) {
                try {
                    const storageRef = ref(storage, `profileImages/teens/${user.uid}`);
                    await uploadBytes(storageRef, profileImage);
                    profileImageUrl = await getDownloadURL(storageRef);
                } catch (uploadErr) {
                    // Storage may be unavailable (not enabled on the project yet); the image is optional,
                    // so continue the signup without it instead of deleting the account.
                    console.warn('Profile image upload failed; continuing without image.', uploadErr);
                    profileImageUrl = '';
                }
            }

            try {
                const userDocData: Record<string, any> = {
                    uid: user.uid,
                    displayName: fullName,
                    name: fullName,
                    email: user.email || '',
                    photoURL: profileImageUrl,
                    role: 'teen',
                    phone: '',
                    city: '',
                    birthDate,
                    profileCompleted: false,
                    status: 'active',
                    profileImageUrl,
                    skills: [],
                    parentName: parentName.trim(),
                    parentEmail: parentEmail.trim(),
                    parentPhone: parentPhone.trim(),
                    parentalConsentStatus: 'pending',
                    termsAcceptedAt: serverTimestamp(),
                    termsVersion: TERMS_VERSION,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                    lastLogin: serverTimestamp(),
                };

                await setDoc(doc(db, 'users', user.uid), userDocData);
                await buildParentalApproval(user.uid, fullName, user.email);
            } catch (firestoreErr) {
                if (profileImageUrl) {
                    try { await deleteObject(ref(storage, `profileImages/teens/${user.uid}`)); } catch (_) {}
                }
                try { await deleteUser(user); } catch (_) {}
                throw firestoreErr;
            }
        } catch (err: any) {
            if (err.code === 'auth/email-already-in-use') {
                setError('משתמש עם אימייל זה כבר קיים. להתחבר?');
            } else if (err.code === 'auth/weak-password') {
                setError('הסיסמה חלשה מדי.');
            } else if (err.code === 'auth/invalid-email') {
                setError('כתובת אימייל לא תקינה.');
            } else if (err.code === 'auth/too-many-requests') {
                setError('יותר מדי ניסיונות. נסה שוב מאוחר יותר.');
            } else {
                setError(err.message || 'הרשמה נכשלה. נסה שוב.');
            }
        } finally {
            setIsLoading(false);
        }
    };

    const handleForgotPassword = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setResetSuccess('');
        if (!resetEmail.trim()) { setError('נא להזין כתובת אימייל.'); return; }
        setIsLoading(true);
        try {
            await sendPasswordResetEmail(auth, resetEmail);
            setResetSuccess('קישור לאיפוס סיסמה נשלח! בדוק את תיבת הדואר שלך.');
        } catch (err: any) {
            if (err.code === 'auth/user-not-found') {
                setError('לא נמצא חשבון עם כתובת אימייל זו.');
            } else {
                setError('שליחה נכשלה. נסה שוב.');
            }
        } finally {
            setIsLoading(false);
        }
    };

    const handleGoogleLogin = async () => {
        setError('');
        // New Google signups must complete youth compliance fields first (same gate as email).
        if (authMode === 'signup') {
            const complianceError = validateYouthCompliance();
            if (complianceError) {
                setError(complianceError);
                return;
            }
            if (!fullName.trim()) {
                setError('נא למלא שם מלא לפני הרשמה עם גוגל.');
                return;
            }
        }
        setIsGoogleLoading(true);
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        try {
            const result = await signInWithPopup(auth, provider);
            const user = result.user;

            const userDocRef = doc(db, 'users', user.uid);
            const userDoc = await getDoc(userDocRef);

            if (!userDoc.exists()) {
                if (authMode !== 'signup') {
                    // Login path created a brand-new account — require compliance via App gate.
                    await setDoc(userDocRef, {
                        uid: user.uid,
                        displayName: user.displayName || '',
                        name: user.displayName || '',
                        email: user.email || '',
                        photoURL: user.photoURL || '',
                        profileImageUrl: user.photoURL || '',
                        role: 'teen',
                        phone: '',
                        city: '',
                        birthDate: '',
                        profileCompleted: false,
                        status: 'active',
                        skills: [],
                        parentalConsentStatus: 'pending',
                        createdAt: serverTimestamp(),
                        updatedAt: serverTimestamp(),
                        lastLogin: serverTimestamp(),
                    });
                } else {
                    const display = fullName.trim() || user.displayName || '';
                    await setDoc(userDocRef, {
                        uid: user.uid,
                        displayName: display,
                        name: display,
                        email: user.email || '',
                        photoURL: user.photoURL || '',
                        profileImageUrl: user.photoURL || '',
                        role: 'teen',
                        phone: '',
                        city: '',
                        birthDate,
                        profileCompleted: false,
                        status: 'active',
                        skills: [],
                        parentName: parentName.trim(),
                        parentEmail: parentEmail.trim(),
                        parentPhone: parentPhone.trim(),
                        parentalConsentStatus: 'pending',
                        termsAcceptedAt: serverTimestamp(),
                        termsVersion: TERMS_VERSION,
                        createdAt: serverTimestamp(),
                        updatedAt: serverTimestamp(),
                        lastLogin: serverTimestamp(),
                    });
                    await buildParentalApproval(user.uid, display, user.email);
                }
            } else {
                const userData = userDoc.data();
                if (userData.role !== 'teen') {
                    await auth.signOut();
                    setError('חשבון זה רשום כתפקיד אחר.');
                    return;
                }
                // Existing teen without DOB: if signup form filled, complete now.
                if (!userData.birthDate && authMode === 'signup') {
                    // parentalConsentStatus/age are server-managed (rules lock them); the approval trigger sets pending.
                    await setDoc(userDocRef, {
                        birthDate,
                        parentName: parentName.trim(),
                        parentEmail: parentEmail.trim(),
                        parentPhone: parentPhone.trim(),
                        termsAcceptedAt: serverTimestamp(),
                        termsVersion: TERMS_VERSION,
                        updatedAt: serverTimestamp(),
                    }, { merge: true });
                    if (userData.parentalConsentStatus !== 'approved') {
                        await buildParentalApproval(user.uid, userData.name || fullName || user.displayName || '', user.email);
                    }
                }
            }
        } catch (err: any) {
            if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') return;
            if (err.code === 'auth/unauthorized-domain') {
                setError('הדומיין אינו מורשה ב-Firebase.');
            } else {
                setError('התחברות עם גוגל נכשלה. נסה שוב.');
            }
        } finally {
            setIsGoogleLoading(false);
        }
    };

    const termsCheckbox = (
        <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
            <input
                type="checkbox"
                checked={acceptedTerms}
                onChange={(e) => setAcceptedTerms(e.target.checked)}
                className="mt-1 rounded border-gray-300 text-purple-600 focus:ring-purple-500"
                required
            />
            <span>
                קראתי ואני מסכים/ה ל
                <button type="button" onClick={() => setLegalModal('terms')} className="text-purple-600 hover:underline mx-1 font-semibold">
                    תקנון השימוש
                </button>
                ו־
                <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-purple-600 hover:underline mx-1 font-semibold">
                    מדיניות הפרטיות
                </a>
            </span>
        </label>
    );

    return (
        <div className="flex items-center justify-center min-h-[calc(100vh-80px)] bg-gray-50">
            <div className="w-full max-w-md p-8 space-y-6 bg-white rounded-xl shadow-lg animate-in fade-in-0 zoom-in-95 duration-300">
                <div className="flex flex-col items-center">
                    <div className="p-3 bg-purple-100 rounded-full mb-4">
                        <UserIcon className="w-10 h-10 text-purple-600" />
                    </div>
                    <h1 className="text-3xl font-bold text-center text-gray-800">{authMode === 'login' ? 'כניסה' : 'הרשמה'}</h1>
                    <p className="text-center text-gray-500">{authMode === 'login' ? 'שמחים לראות אותך שוב!' : 'צור חשבון חדש והתחל לעבוד'}</p>
                </div>
                {isForgotPassword ? (
                    <form onSubmit={handleForgotPassword} className="space-y-4">
                        <p className="text-sm text-gray-600 text-center">הזן את כתובת האימייל שלך ונשלח לך קישור לאיפוס הסיסמה.</p>
                        <div>
                            <label htmlFor="reset-email" className="block text-sm font-medium text-gray-700">כתובת אימייל</label>
                            <input id="reset-email" type="email" required value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="your@email.com" />
                        </div>
                        {error && <p role="alert" className="text-sm text-red-600 text-center">{error}</p>}
                        {resetSuccess && <p role="status" className="text-sm text-green-600 text-center">{resetSuccess}</p>}
                        <button type="submit" disabled={isLoading} className="w-full flex justify-center py-3 px-4 border border-transparent rounded-lg shadow-sm font-medium text-white bg-purple-600 hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                            {isLoading ? 'שולח...' : 'שלח קישור לאיפוס'}
                        </button>
                        <button type="button" onClick={() => { setIsForgotPassword(false); setError(''); setResetSuccess(''); }} className="w-full text-sm text-gray-500 hover:underline">
                            חזרה להתחברות
                        </button>
                    </form>
                ) : authMode === 'login' ? (
                    <form onSubmit={handleLogin} className="space-y-6">
                        <div>
                            <label htmlFor="email" className="block text-sm font-medium text-gray-700">כתובת אימייל</label>
                            <input id="email" name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="your@email.com" />
                        </div>
                        <div>
                            <label htmlFor="password" className="block text-sm font-medium text-gray-700">סיסמה</label>
                            <input id="password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="********" />
                            <div className="text-left mt-1">
                                <button type="button" onClick={() => { setIsForgotPassword(true); setError(''); setResetEmail(email); }} className="text-sm text-purple-600 hover:underline">שכחת סיסמה?</button>
                            </div>
                        </div>
                        {error && <p role="alert" className="text-sm text-red-600 text-center">{error}</p>}
                        <button type="submit" disabled={isLoading} className="w-full flex justify-center py-3 px-4 border border-transparent rounded-lg shadow-sm font-medium text-white bg-purple-600 hover:bg-purple-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-purple-500 transition-colors duration-300 disabled:opacity-50 disabled:cursor-not-allowed">
                            {isLoading ? 'מתחבר...' : 'התחברות'}
                        </button>
                    </form>
                ) : (
                    <form onSubmit={handleSignup} className="space-y-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-700 text-center mb-2">תמונת פרופיל (אופציונלי)</label>
                            <div className="flex justify-center">
                                <div className="relative">
                                    <img src={imagePreview || `https://ui-avatars.com/api/?name=${encodeURIComponent(fullName || ' ')}&background=E9D5FF&color=8B5CF6&bold=true`} alt="תצוגה מקדימה" className="w-24 h-24 rounded-full object-cover border-2 border-gray-300" />
                                    <label htmlFor="profileImage" className="absolute -bottom-1 -right-1 bg-purple-600 text-white p-2 rounded-full cursor-pointer hover:bg-purple-700 transition-colors shadow-md">
                                        <PencilIcon className="w-4 h-4" />
                                        <input id="profileImage" name="profileImage" type="file" className="hidden" accept="image/jpeg,image/png,image/webp" onChange={handleImageChange} />
                                    </label>
                                </div>
                            </div>
                        </div>
                        <div>
                            <label htmlFor="fullName" className="block text-sm font-medium text-gray-700">שם מלא</label>
                            <input id="fullName" name="fullName" type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="ישראל ישראלי" />
                        </div>
                        <div>
                            <label htmlFor="birthDate" className="block text-sm font-medium text-gray-700">תאריך לידה</label>
                            <input id="birthDate" name="birthDate" type="date" required min={DOB.min} max={DOB.max} value={birthDate} onChange={(e) => setBirthDate(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" />
                            <p className="text-xs text-gray-400 mt-1">הפלטפורמה מיועדת לגילאי 14–18 בלבד</p>
                        </div>
                        <div>
                            <label htmlFor="email-signup" className="block text-sm font-medium text-gray-700">כתובת אימייל</label>
                            <input id="email-signup" name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="your@email.com" />
                        </div>
                        <div>
                            <label htmlFor="password-signup" className="block text-sm font-medium text-gray-700">סיסמה (לפחות {MIN_PASSWORD_LENGTH} תווים)</label>
                            <input id="password-signup" name="password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="********" />
                        </div>
                        <div>
                            <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700">אימות סיסמה</label>
                            <input id="confirmPassword" name="confirmPassword" type="password" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="********" />
                        </div>
                        <div className="border-t border-gray-200 pt-4 mt-2 space-y-3">
                            <p className="text-sm font-semibold text-gray-800 text-center">פרטי הורה / אפוטרופוס (חובה)</p>
                            <div>
                                <label htmlFor="parentName" className="block text-sm font-medium text-gray-700">שם הורה</label>
                                <input id="parentName" name="parentName" type="text" required value={parentName} onChange={(e) => setParentName(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="שם מלא של ההורה" />
                            </div>
                            <div>
                                <label htmlFor="parentEmail" className="block text-sm font-medium text-gray-700">אימייל הורה</label>
                                <input id="parentEmail" name="parentEmail" type="email" required value={parentEmail} onChange={(e) => setParentEmail(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="parent@email.com" />
                            </div>
                            <div>
                                <label htmlFor="parentPhone" className="block text-sm font-medium text-gray-700">טלפון הורה</label>
                                <input id="parentPhone" name="parentPhone" type="tel" required value={parentPhone} onChange={(e) => setParentPhone(e.target.value)} className="mt-1 w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="05X-XXXXXXX" dir="ltr" />
                            </div>
                        </div>
                        {termsCheckbox}
                        {error && <p role="alert" className="text-sm text-red-600 text-center">{error}</p>}
                        <button type="submit" disabled={isLoading} className="w-full flex justify-center py-3 px-4 border border-transparent rounded-lg shadow-sm font-medium text-white bg-purple-600 hover:bg-purple-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-purple-500 transition-colors duration-300 disabled:opacity-50 disabled:cursor-not-allowed">
                            {isLoading ? 'יוצר חשבון...' : 'הרשמה'}
                        </button>
                    </form>
                )}
                <div className="relative my-4">
                    <div className="absolute inset-0 flex items-center" aria-hidden="true"><div className="w-full border-t border-gray-300"></div></div>
                    <div className="relative flex justify-center text-sm"><span className="px-2 bg-white text-gray-500">או המשך עם</span></div>
                </div>
                <button type="button" onClick={handleGoogleLogin} disabled={isGoogleLoading} className="w-full flex justify-center items-center gap-3 py-3 px-4 border border-gray-300 rounded-lg shadow-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-purple-500 transition-colors duration-300 disabled:opacity-50 disabled:cursor-not-allowed">
                    <GoogleIcon className="w-5 h-5" />
                    {isGoogleLoading ? 'טוען...' : <span>{authMode === 'login' ? 'התחברות עם גוגל' : 'הרשמה עם גוגל'}</span>}
                </button>
                <p className="text-center text-sm text-gray-600 mt-6">
                    {authMode === 'login' ? 'אין לך עדיין חשבון? ' : 'יש לך כבר חשבון? '}
                    <button onClick={() => { setAuthMode(authMode === 'login' ? 'signup' : 'login'); setError(''); }} className="font-semibold text-purple-600 hover:underline focus:outline-none focus:ring-2 focus:ring-purple-500 rounded">
                        {authMode === 'login' ? 'הרשם כאן' : 'התחבר'}
                    </button>
                </p>
                <p className="text-center text-sm text-gray-500">
                    <a href="/privacy" target="_blank" rel="noopener noreferrer" className="hover:text-purple-600 underline">מדיניות פרטיות</a>
                </p>
                {onBack && (
                    <button onClick={onBack} className="w-full text-center text-sm text-gray-500 hover:text-purple-600 transition-colors mt-2">← חזרה לדף הראשי</button>
                )}
            </div>
            {legalModal && (
                <LegalModal initialTab={legalModal} onClose={() => setLegalModal(null)} />
            )}
        </div>
    );
};
export default TeenLoginPage;
