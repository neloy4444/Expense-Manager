import { useEffect, useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { auth, FIREBASE_PROJECT_ID, googleProvider } from '../lib/firebase';
import { ensureUserProfile, setPendingRegistrationMeta } from '../lib/dataService';
import { TRANSLATIONS } from '../shared/i18n';
import { MASTER_ADMIN_EMAIL, type Language } from '../shared/types';
import { EMAIL_PATTERN, identifierToEmail, LIMITS } from '../shared/validation';

type AuthMode = 'signin' | 'register' | 'forgot';

function readAuthHashMode(): AuthMode {
  const hash = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (hash === 'register' || hash === 'signup') return 'register';
  if (hash === 'forgot-password' || hash === 'forgot') return 'forgot';
  return 'signin';
}

interface AuthScreenProps {
  lang: Language;
  onChangeLang: (lang: Language) => void;
  disabledBanner: boolean;
  onClearDisabledBanner: () => void;
}

export function AuthScreen({
  lang,
  onChangeLang,
  disabledBanner,
  onClearDisabledBanner,
}: AuthScreenProps) {
  const t = TRANSLATIONS[lang];
  const [mode, setMode] = useState<AuthMode>(() => readAuthHashMode());
  const [identifier, setIdentifier] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);
  const [emailProviderDisabled, setEmailProviderDisabled] = useState(false);

  useEffect(() => {
    const onHash = () => {
      const next = readAuthHashMode();
      setMode(next);
      setError(null);
      setResetSent(false);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setResetSent(false);
    setEmailProviderDisabled(false);
    const targetHash =
      next === 'register' ? '#register' : next === 'forgot' ? '#forgot-password' : '#login';
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
  };

  const mapAuthError = (err: unknown): string => {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/operation-not-allowed') {
      setEmailProviderDisabled(true);
      return t.emailAuthNotEnabledTitle;
    }
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found'
    ) {
      return lang === 'bn'
        ? 'ভুল ইমেইল/ইউজারনেম অথবা পাসওয়ার্ড।'
        : 'Invalid email/username or password.';
    }
    if (code === 'auth/email-already-in-use') {
      return lang === 'bn'
        ? 'এই ইমেইল ঠিকানায় ইতিমধ্যে একটি অ্যাকাউন্ট রয়েছে।'
        : 'An account with this email already exists.';
    }
    if (code === 'auth/invalid-email') {
      return lang === 'bn' ? 'সঠিক ইমেইল ঠিকানা লিখুন।' : 'Please enter a valid email address.';
    }
    if (code === 'auth/weak-password') {
      return lang === 'bn'
        ? 'পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।'
        : 'Password is too weak. Use at least 8 characters.';
    }
    if (code === 'auth/too-many-requests') {
      return lang === 'bn'
        ? 'অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।'
        : 'Too many attempts. Please wait a moment and try again.';
    }
    if (code === 'auth/popup-closed-by-user') {
      return lang === 'bn' ? 'Google সাইন-ইন বাতিল করা হয়েছে।' : 'Google sign-in was cancelled.';
    }
    if (code === 'auth/user-disabled') {
      return t.accountDisabledBody;
    }
    return err instanceof Error ? err.message : t.somethingWentWrong;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetSent(false);
    setEmailProviderDisabled(false);
    onClearDisabledBanner();
    setSubmitting(true);

    try {
      if (mode === 'forgot') {
        const cleanEmail = email.trim().toLowerCase();
        if (!EMAIL_PATTERN.test(cleanEmail)) {
          setError(
            lang === 'bn' ? 'সঠিক ইমেইল ঠিকানা লিখুন।' : 'Please enter a valid email address.',
          );
          setSubmitting(false);
          return;
        }
        try {
          await sendPasswordResetEmail(auth, cleanEmail);
        } catch (resetErr) {
          const code = (resetErr as { code?: string })?.code ?? '';
          // Avoid leaking whether an email exists on user-not-found
          if (code !== 'auth/user-not-found') {
            throw resetErr;
          }
        }
        setResetSent(true);
        setSubmitting(false);
        return;
      }

      if (mode === 'signin') {
        const cleanId = identifier.trim();
        if (!cleanId || !password) {
          setError(
            lang === 'bn'
              ? 'ইমেইল/ইউজারনেম এবং পাসওয়ার্ড দিন।'
              : 'Enter your email/username and password.',
          );
          setSubmitting(false);
          return;
        }
        const resolvedEmail = identifierToEmail(cleanId);
        await signInWithEmailAndPassword(auth, resolvedEmail, password);
        return;
      }

      // Public self-registration: Full Name, Email, and Password only.
      // Role is strictly assigned as normal "user" on both client & Firestore Security Rules.
      const cleanName = fullName.trim();
      const cleanEmail = email.trim().toLowerCase();

      if (!cleanName || cleanName.length > LIMITS.displayNameMax) {
        setError(
          lang === 'bn'
            ? 'পুরো নাম লিখুন (সর্বোচ্চ ৮০ অক্ষর)।'
            : `Full name is required (max ${LIMITS.displayNameMax} characters).`,
        );
        setSubmitting(false);
        return;
      }
      if (!EMAIL_PATTERN.test(cleanEmail) || cleanEmail.length > LIMITS.emailMax) {
        setError(
          lang === 'bn' ? 'সঠিক ইমেইল ঠিকানা লিখুন।' : 'Please enter a valid email address.',
        );
        setSubmitting(false);
        return;
      }
      if (cleanEmail === MASTER_ADMIN_EMAIL.toLowerCase()) {
        setError(
          lang === 'bn'
            ? 'এই ইমেইল ঠিকানাটি সংরক্ষিত। অনুগ্রহ করে সাইন ইন করুন।'
            : 'This email address is reserved. Please sign in instead.',
        );
        setSubmitting(false);
        return;
      }
      if (password.length < LIMITS.passwordMin) {
        setError(
          lang === 'bn'
            ? `পাসওয়ার্ড কমপক্ষে ${LIMITS.passwordMin} অক্ষরের হতে হবে।`
            : `Password must be at least ${LIMITS.passwordMin} characters.`,
        );
        setSubmitting(false);
        return;
      }
      if (confirmPassword !== password) {
        setError(
          lang === 'bn'
            ? 'দুটি পাসওয়ার্ড এক নয়।'
            : 'Passwords do not match.',
        );
        setSubmitting(false);
        return;
      }

      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      setPendingRegistrationMeta(cred.user.uid, {
        displayName: cleanName,
        preferredLang: lang,
      });
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      await ensureUserProfile(cred.user, {
        displayName: cleanName,
        authProvider: 'password',
        preferredLang: lang,
      });
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setResetSent(false);
    setEmailProviderDisabled(false);
    onClearDisabledBanner();
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#07111F] text-[#F1F5F9] flex flex-col">
      {/* Minimal top strip */}
      <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-[#1E3249]">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <div className="w-8 h-8 rounded-lg bg-[#10B981]/15 flex items-center justify-center">
            <Wallet className="w-4 h-4 text-[#10B981]" />
          </div>
          <span className="text-base font-semibold tracking-tight text-[#F1F5F9]">
            {t.appName}
          </span>
        </div>

        <div className="inline-flex items-center p-1 rounded-lg bg-[#0D1B2A] border border-[#1E3249]">
          <button
            type="button"
            onClick={() => onChangeLang('en')}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              lang === 'en'
                ? 'bg-[#10B981] text-[#04130E]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            EN
          </button>
          <button
            type="button"
            onClick={() => onChangeLang('bn')}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              lang === 'bn'
                ? 'bg-[#10B981] text-[#04130E]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            বাংলা
          </button>
        </div>
      </div>

      {/* Main split content */}
      <div className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12 lg:py-16">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          {/* Left editorial panel */}
          <div className="lg:col-span-6 flex flex-col justify-center order-2 lg:order-1">
            <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-[#F1F5F9] leading-tight text-balance">
              {t.appName}
            </h1>
            <p className="mt-3 sm:mt-4 text-sm sm:text-base text-[#94A3B8] leading-relaxed max-w-md">
              {t.tagline}
            </p>

            <div className="mt-8 sm:mt-10 space-y-5 border-t border-[#1E3249] pt-6 sm:pt-8">
              <div>
                <h2 className="text-sm font-semibold text-[#F1F5F9]">
                  {lang === 'bn' ? 'ভূমিকা ভিত্তিক আলাদা হিসাব' : 'Role-separated ledgers'}
                </h2>
                <p className="mt-1 text-sm text-[#7C8FA6]">
                  {lang === 'bn'
                    ? 'সাধারণ ব্যবহারকারীরা কেবল নিজের কনভেয়্যান্স বিল ও খরচ দেখবেন। মাস্টার অ্যাডমিন সকল হিসাব পরিচালনা করতে পারবেন।'
                    : 'Standard users access strictly their own Conveyance Bills, expenses, and reports. Only the Master Admin oversees all accounts.'}
                </p>
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[#F1F5F9]">
                  {lang === 'bn' ? 'দৈনিক, মাসিক ও বার্ষিক রিপোর্ট' : 'Daily, monthly, and yearly reports'}
                </h2>
                <p className="mt-1 text-sm text-[#7C8FA6]">
                  {lang === 'bn'
                    ? 'বাংলাদেশি টাকায় (BDT) কনভেয়্যান্স বিল প্রিন্ট/PDF এবং Excel-উপযোগী CSV এক্সপোর্ট।'
                    : 'Print A4 Conveyance Bills to PDF and export UTF-8 CSV summaries in Bangladeshi Taka (BDT).'}
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs text-[#7C8FA6] pt-1">
                <ShieldCheck className="w-4 h-4 text-[#10B981] shrink-0" />
                <span>{t.securityHint}</span>
              </div>
            </div>
          </div>

          {/* Right auth card */}
          <div className="lg:col-span-6 flex items-center order-1 lg:order-2">
            <div className="w-full rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5 sm:p-8 shadow-xl">
              {mode !== 'forgot' ? (
                <div className="flex items-center gap-1 p-1 rounded-lg bg-[#07111F] border border-[#1E3249] mb-6">
                  <button
                    type="button"
                    onClick={() => switchMode('signin')}
                    className={`flex-1 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      mode === 'signin'
                        ? 'bg-[#122336] text-[#F1F5F9]'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {t.tabSignIn}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className={`flex-1 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      mode === 'register'
                        ? 'bg-[#122336] text-[#F1F5F9]'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {t.tabRegister}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="mb-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {t.backToSignIn}
                </button>
              )}

              <h2 className="text-xl font-semibold text-[#F1F5F9]">
                {mode === 'signin'
                  ? t.signInTitle
                  : mode === 'register'
                    ? t.registerTitle
                    : t.forgotPasswordTitle}
              </h2>
              <p className="mt-1 text-sm text-[#94A3B8]">
                {mode === 'forgot' ? t.forgotPasswordSubtitle : t.authSubtitle}
              </p>

              {disabledBanner && (
                <div className="mt-5 p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2.5 text-sm text-red-200">
                  <Lock className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-red-300">{t.accountDisabledTitle}</div>
                    <p className="mt-0.5 text-xs text-red-200/80">{t.accountDisabledBody}</p>
                  </div>
                </div>
              )}

              {emailProviderDisabled && (
                <div className="mt-5 p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-sm text-amber-100">
                  <div className="font-medium text-amber-300">{t.emailAuthNotEnabledTitle}</div>
                  <p className="mt-1 text-xs text-amber-100/85 leading-relaxed">
                    {t.emailAuthNotEnabledBody}
                  </p>
                  <a
                    href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-[#10B981] hover:underline"
                  >
                    {t.openConsoleLink}
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}

              {resetSent && mode === 'forgot' && (
                <div className="mt-5 p-3.5 rounded-lg bg-[#10B981]/10 border border-[#10B981]/35 flex items-start gap-2.5 text-sm text-[#F1F5F9]">
                  <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-[#10B981]">{t.resetEmailSentTitle}</div>
                    <p className="mt-0.5 text-xs text-[#94A3B8]">{t.resetEmailSentBody}</p>
                  </div>
                </div>
              )}

              {error && !emailProviderDisabled && (
                <div className="mt-5 p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-sm text-red-200">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                {mode === 'signin' && (
                  <div>
                    <label
                      htmlFor="login-identifier"
                      className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                    >
                      {t.identifierLabel}
                    </label>
                    <input
                      id="login-identifier"
                      type="text"
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder={t.identifierPlaceholder}
                      className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981] transition-colors"
                      required
                    />
                  </div>
                )}

                {mode === 'register' && (
                  <>
                    <div>
                      <label
                        htmlFor="reg-name"
                        className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                      >
                        {t.fullNameLabel}
                      </label>
                      <input
                        id="reg-name"
                        type="text"
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder={t.fullNamePlaceholder}
                        maxLength={LIMITS.displayNameMax}
                        className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981] transition-colors"
                        required
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="reg-email"
                        className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                      >
                        {t.emailLabel}
                      </label>
                      <input
                        id="reg-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={t.emailPlaceholder}
                        maxLength={LIMITS.emailMax}
                        className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981] transition-colors"
                        required
                      />
                    </div>
                  </>
                )}

                {mode === 'forgot' && (
                  <div>
                    <label
                      htmlFor="forgot-email"
                      className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                    >
                      {t.emailLabel}
                    </label>
                    <input
                      id="forgot-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.emailPlaceholder}
                      maxLength={LIMITS.emailMax}
                      className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981] transition-colors"
                      required
                    />
                  </div>
                )}

                {mode !== 'forgot' && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="auth-password"
                        className="block text-xs font-medium text-[#94A3B8]"
                      >
                        {t.passwordLabel}
                      </label>
                      {mode === 'signin' && (
                        <button
                          type="button"
                          onClick={() => switchMode('forgot')}
                          className="text-xs font-medium text-[#10B981] hover:underline cursor-pointer"
                        >
                          {t.forgotPasswordLink}
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={t.passwordPlaceholder}
                        className="w-full h-11 pl-3.5 pr-11 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981] transition-colors"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label="Toggle password visibility"
                        className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-[#7C8FA6] hover:text-[#F1F5F9] cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}

                {mode === 'register' && (
                  <div>
                    <label
                      htmlFor="reg-confirm-password"
                      className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                    >
                      {t.confirmPasswordLabel}
                    </label>
                    <input
                      id="reg-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={t.confirmPasswordPlaceholder}
                      className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981] transition-colors"
                      required
                    />
                    <p className="mt-2 text-[11px] text-[#7C8FA6] leading-relaxed">
                      {t.standardUserRoleHint}
                    </p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#04130E] font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  {submitting
                    ? t.loading
                    : mode === 'signin'
                      ? t.signInBtn
                      : mode === 'register'
                        ? t.registerBtn
                        : t.sendResetBtn}
                </button>
              </form>

              {mode !== 'forgot' && (
                <>
                  <div className="my-5 flex items-center gap-3 text-xs text-[#7C8FA6]">
                    <div className="flex-1 h-px bg-[#1E3249]" />
                    <span>{t.orContinueWith}</span>
                    <div className="flex-1 h-px bg-[#1E3249]" />
                  </div>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleGoogleSignIn}
                    className="w-full h-11 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#2B4563] text-sm font-medium text-[#F1F5F9] flex items-center justify-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#EA4335"
                        d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.5 14.6 2.6 12 2.6 6.8 2.6 2.6 6.8 2.6 12s4.2 9.4 9.4 9.4c5.4 0 9-3.8 9-9.1 0-.6-.1-1.1-.2-1.6H12z"
                      />
                    </svg>
                    {t.googleSignInBtn}
                  </button>

                  <p className="mt-5 text-center text-xs text-[#94A3B8]">
                    {mode === 'signin' ? (
                      <>
                        {t.noAccountYet}{' '}
                        <button
                          type="button"
                          onClick={() => switchMode('register')}
                          className="font-semibold text-[#10B981] hover:underline cursor-pointer"
                        >
                          {t.createAccountLink}
                        </button>
                      </>
                    ) : (
                      <>
                        {t.alreadyHaveAccount}{' '}
                        <button
                          type="button"
                          onClick={() => switchMode('signin')}
                          className="font-semibold text-[#10B981] hover:underline cursor-pointer"
                        >
                          {t.signInBtn}
                        </button>
                      </>
                    )}
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
