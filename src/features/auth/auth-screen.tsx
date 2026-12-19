'use client';

import { StudioBrand, ThemeToggle } from '../shared/studio-appearance';

import { useEffect, useState, type FormEvent } from 'react';
import styles from './auth.module.css';

type AuthMode = 'signin' | 'register' | 'forgot-request' | 'forgot-verify' | 'forgot-password';

interface AuthScreenProps {
  api: <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;
  onSuccess: () => Promise<void>;
  initialFailure?: string;
  initialNotice?: string;
  mockAuthEnabled?: boolean;
}

interface ApiErrorLike {
  status: number;
  code?: string;
}

function isApiError(error: unknown): error is ApiErrorLike {
  return typeof error === 'object' && error !== null && 'status' in error;
}

export function AuthScreen({
  api,
  onSuccess,
  initialFailure = '',
  initialNotice = '',
  mockAuthEnabled = false,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [tokenHash, setTokenHash] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(initialNotice);
  const [failure, setFailure] = useState(initialFailure);
  const [isReturningUser, setIsReturningUser] = useState(false);

  // Check URL parameters on mount for auth callbacks or recovery tokens
  useEffect(() => {
    try {
      if (localStorage.getItem('chordly_returning_user') === '1') {
        setIsReturningUser(true);
      }
      const url = new URL(window.location.href);
      const params = url.searchParams;

      if (params.has('auth_error')) {
        setFailure('The sign-in link or Google sign-in could not be completed. Try again.');
        window.history.replaceState(null, '', window.location.pathname);
      }

      // If user navigated here via a password reset/recovery token link
      const typeParam = params.get('type');
      const tokenParam = params.get('token_hash') || params.get('token');
      if (tokenParam && (typeParam === 'recovery' || params.has('recovery'))) {
        setTokenHash(tokenParam);
        setMode('forgot-verify');
        setNotice('Recovery token detected from link. Click Verify token to proceed.');
        window.history.replaceState(null, '', window.location.pathname);
      }
    } catch {
      // Ignore URL parsing errors
    }
  }, []);

  async function perform(action: () => Promise<void>, fallbackMessage: string) {
    setBusy(true);
    setNotice('');
    setFailure('');
    try {
      await action();
    } catch (error) {
      if (isApiError(error)) {
        if (error.status === 429 || error.code === 'rate_limited') {
          setFailure('Too many requests. Wait a moment and try again.');
        } else if (error.code === 'email_not_confirmed' || error.status === 403) {
          setFailure('Confirm your email before signing in. Check your inbox and spam folder for the confirmation email.');
        } else if (error.code === 'auth_operation_failed' || error.status === 400) {
          if (mode === 'signin') {
            setFailure('Invalid email or password. Check your credentials and try again.');
          } else if (mode === 'forgot-verify') {
            setFailure('Invalid or expired recovery token. Request a new reset email.');
          } else {
            setFailure(fallbackMessage);
          }
        } else if (error.status === 503 || error.code === 'auth_unavailable') {
          setFailure('Authentication service is temporarily unavailable. Try again shortly.');
        } else {
          setFailure(fallbackMessage);
        }
      } else {
        setFailure(fallbackMessage);
      }
    } finally {
      setBusy(false);
    }
  }

  function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const inputEmail = String(formData.get('email') || '').trim();
    const password = String(formData.get('password') || '');

    setEmail(inputEmail);

    void perform(async () => {
      await api('auth/login', { email: inputEmail, password });
      try {
        localStorage.setItem('chordly_returning_user', '1');
      } catch {}
      await onSuccess();
    }, 'Could not sign in. Check your email and password and confirm your email if required.');
  }

  function handleRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const inputEmail = String(formData.get('email') || '').trim();
    const password = String(formData.get('password') || '');

    if (password.length < 12) {
      setFailure('Password must be at least 12 characters.');
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setFailure('Use a password of at most 72 bytes.');
      return;
    }

    setEmail(inputEmail);

    void perform(async () => {
      await api('auth/register', { email: inputEmail, password });
      form.reset();
      setMode('signin');
      setNotice('Check your email for a confirmation link, then return here to sign in.');
    }, 'Could not complete registration. Check your details and try again.');
  }

  function handleForgotRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const inputEmail = String(new FormData(form).get('email') || '').trim();

    setEmail(inputEmail);

    void perform(async () => {
      await api('auth/reset', { email: inputEmail });
      setNotice('Check your email for recovery instructions and your recovery token.');
      setMode('forgot-verify');
    }, 'Could not request password recovery. Try again later.');
  }

  function handleForgotVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const token = String(new FormData(form).get('token_hash') || '').trim();

    if (!token) {
      setFailure('Enter the recovery token.');
      return;
    }

    setTokenHash(token);

    void perform(async () => {
      await api('auth/confirm', { type: 'recovery', token_hash: token });
      setNotice('Token verified! Set your new password below.');
      setMode('forgot-password');
    }, 'Invalid or expired recovery token. Request a new password reset email.');
  }

  function handleSetNewPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = String(new FormData(form).get('password') || '');

    if (password.length < 12) {
      setFailure('Password must be at least 12 characters.');
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setFailure('Use a password of at most 72 bytes.');
      return;
    }

    void perform(async () => {
      await api('auth/password', { password });
      try {
        await onSuccess();
      } catch {
        setMode('signin');
        setNotice('Password updated successfully. You can now sign in.');
      }
    }, 'Could not update password. Try again.');
  }

  function handleGoogleSignIn() {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setFailure('You are offline. Connect to the internet to sign in with Google.');
      return;
    }
    void perform(async () => {
      const { url } = await api<{ url: string }>('auth/google', {});
      window.location.replace(url);
    }, 'Could not start Google sign-in. Check that Google is enabled in Supabase.');
  }

  return (
    <div className={styles.authContainer}>
      <div className={styles.authLayout}>
      <aside className={styles.authIntro}>
        <StudioBrand />
        <p>Your music, ready for the room.</p>
        <span>Prepare chord charts, build setlists and keep your band on the same song.</span>
      </aside>
      <main className={styles.authCard}>
        <div className={styles.appearance}><ThemeToggle /></div>
        <div className={styles.cardHeader}>
          {/* Official Chordly Studio logo */}
          <StudioBrand />

          {mode === 'signin' && (
            <>
              <h1 className={styles.title}>{isReturningUser ? 'Welcome Back' : 'Welcome to Chordly'}</h1>
              <p className={styles.subtitle}>
                {isReturningUser
                  ? 'Sign in to continue to Chordly Studio'
                  : 'Sign in or create an account to get started'}
              </p>
            </>
          )}

          {mode === 'register' && (
            <>
              <h1 className={styles.title}>Create Account</h1>
              <p className={styles.subtitle}>Join Chordly Studio to organize chords and rehearse</p>
            </>
          )}

          {mode === 'forgot-request' && (
            <>
              <h1 className={styles.title}>Reset Password</h1>
              <p className={styles.subtitle}>Enter your email to receive a recovery token</p>
            </>
          )}

          {mode === 'forgot-verify' && (
            <>
              <h1 className={styles.title}>Verify Recovery Token</h1>
              <p className={styles.subtitle}>Enter the recovery token from your email</p>
            </>
          )}

          {mode === 'forgot-password' && (
            <>
              <h1 className={styles.title}>Set New Password</h1>
              <p className={styles.subtitle}>Choose a new password with at least 12 characters</p>
            </>
          )}
        </div>

        {/* Actionable Notice / Success Alert */}
        {notice && (
          <div className={`${styles.alertBox} ${styles.alertNotice}`} role="status" aria-live="polite">
            <svg className={styles.alertIcon} width="18" height="18" viewBox="0 0 20 20" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                clipRule="evenodd"
              />
            </svg>
            <div>{notice}</div>
          </div>
        )}

        {/* Actionable Error / Failure Alert */}
        {failure && (
          <div className={`${styles.alertBox} ${styles.alertFailure}`} role="alert" aria-live="assertive">
            <svg className={styles.alertIcon} width="18" height="18" viewBox="0 0 20 20" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                clipRule="evenodd"
              />
            </svg>
            <div>{failure}</div>
          </div>
        )}

        {/* MODE: SIGN IN */}
        {mode === 'signin' && (
          <>
            <form className={styles.form} onSubmit={handleSignIn}>
              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="signin-email">
                  Email
                </label>
                <div className={styles.inputWrapper}>
                  <span className={styles.inputIcon} aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="4" width="20" height="16" rx="2" />
                      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                    </svg>
                  </span>
                  <input
                    id="signin-email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    defaultValue={email}
                    autoComplete="email"
                    required
                    maxLength={254}
                    placeholder="Email or Username"
                    className={styles.input}
                    disabled={busy}
                  />
                </div>
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="signin-password">
                  Password
                </label>
                <div className={styles.inputWrapper}>
                  <span className={styles.inputIcon} aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  </span>
                  <input
                    id="signin-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="current-password"
                    required
                    maxLength={72}
                    placeholder="Password"
                    className={`${styles.input} ${styles.inputWithToggle}`}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className={styles.toggleButton}
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    disabled={busy}
                  >
                    {showPassword ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
                        <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
                        <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
                        <line x1="2" y1="2" x2="22" y2="22" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div className={styles.fieldMeta}>
                <button
                  type="button"
                  className={styles.forgotLink}
                  onClick={() => {
                    setMode('forgot-request');
                    setNotice('');
                    setFailure('');
                  }}
                  disabled={busy}
                >
                  Forgot password?
                </button>
              </div>

              <button type="submit" className={styles.primaryButton} disabled={busy}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                  <polyline points="10 17 15 12 10 7" />
                  <line x1="15" y1="12" x2="3" y2="12" />
                </svg>
                Sign In
              </button>
            </form>

            <div className={styles.divider}>
              <span>or</span>
            </div>

            <button type="button" className={styles.googleButton} onClick={handleGoogleSignIn} disabled={busy}>
              <svg width="18" height="18" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.14-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98Z"
                />
              </svg>
              Continue with Google
            </button>

            {/* Quick Test Login Accounts (gated behind ENABLE_MOCK_AUTH in non-production) */}
            {mockAuthEnabled && (
            <div
              className={styles.testAccounts}
            >
              <div
                className={styles.testAccountsHeader}
              >
                <span>🧪 Quick Test Accounts</span>
                <span className={styles.testAccountsHint}>
                  Choose an account to sign in
                </span>
              </div>
              <div className={styles.testAccountsList}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const emailInput = document.getElementById('signin-email') as HTMLInputElement | null;
                    const passInput = document.getElementById('signin-password') as HTMLInputElement | null;
                    if (emailInput && passInput) {
                      emailInput.value = 'user1@chordly.studio';
                      passInput.value = 'Password12345!';
                    }
                    void perform(async () => {
                      await api('auth/login', { email: 'user1@chordly.studio', password: 'Password12345!' });
                      await onSuccess();
                    }, 'Could not sign in as User 1.');
                  }}
                  className={styles.testAccount}
                >
                  <span className={styles.testAccountName}>👤 User 1 (Musician • Guitar)</span>
                  <span className={styles.testAccountEmail}>user1@chordly.studio</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const emailInput = document.getElementById('signin-email') as HTMLInputElement | null;
                    const passInput = document.getElementById('signin-password') as HTMLInputElement | null;
                    if (emailInput && passInput) {
                      emailInput.value = 'user2@chordly.studio';
                      passInput.value = 'Password12345!';
                    }
                    void perform(async () => {
                      await api('auth/login', { email: 'user2@chordly.studio', password: 'Password12345!' });
                      await onSuccess();
                    }, 'Could not sign in as User 2.');
                  }}
                  className={styles.testAccount}
                >
                  <span className={styles.testAccountName}>👤 User 2 (Singer • Viewer)</span>
                  <span className={styles.testAccountEmail}>user2@chordly.studio</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const emailInput = document.getElementById('signin-email') as HTMLInputElement | null;
                    const passInput = document.getElementById('signin-password') as HTMLInputElement | null;
                    if (emailInput && passInput) {
                      emailInput.value = 'dony@chordly.studio';
                      passInput.value = 'Password12345!';
                    }
                    void perform(async () => {
                      await api('auth/login', { email: 'dony@chordly.studio', password: 'Password12345!' });
                      await onSuccess();
                    }, 'Could not sign in as Dony Varghese.');
                  }}
                  className={styles.testAccount}
                >
                  <span className={styles.testAccountName}>👤 Dony Varghese (Demo)</span>
                  <span className={styles.testAccountEmail}>dony@chordly.studio</span>
                </button>
              </div>
            </div>
            )}

            <div className={styles.secondaryActions}>
              <div>
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  className={styles.linkButton}
                  onClick={() => {
                    setMode('register');
                    setNotice('');
                    setFailure('');
                  }}
                  disabled={busy}
                >
                  Create Account
                </button>
              </div>
            </div>
          </>
        )}

        {/* MODE: REGISTER */}
        {mode === 'register' && (
          <>
            <form className={styles.form} onSubmit={handleRegister}>
              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="register-email">
                  Email
                </label>
                <div className={styles.inputWrapper}>
                  <span className={styles.inputIcon} aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="4" width="20" height="16" rx="2" />
                      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                    </svg>
                  </span>
                  <input
                    id="register-email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    defaultValue={email}
                    autoComplete="email"
                    required
                    maxLength={254}
                    placeholder="name@example.com"
                    className={styles.input}
                    disabled={busy}
                  />
                </div>
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="register-password">
                  Password
                </label>
                <div className={styles.inputWrapper}>
                  <span className={styles.inputIcon} aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  </span>
                  <input
                    id="register-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="new-password"
                    required
                    minLength={12}
                    maxLength={72}
                    placeholder="At least 12 characters"
                    className={`${styles.input} ${styles.inputWithToggle}`}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className={styles.toggleButton}
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    disabled={busy}
                  >
                    {showPassword ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
                        <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
                        <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
                        <line x1="2" y1="2" x2="22" y2="22" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
                <p className={styles.hintText}>Use a password of at least 12 characters.</p>
              </div>

              <button type="submit" className={styles.primaryButton} disabled={busy}>
                Create account
              </button>
            </form>

            <div className={styles.secondaryActions}>
              <div>
                Already have an account?{' '}
                <button
                  type="button"
                  className={styles.linkButton}
                  onClick={() => {
                    setMode('signin');
                    setNotice('');
                    setFailure('');
                  }}
                  disabled={busy}
                >
                  Sign in
                </button>
              </div>
            </div>
          </>
        )}

        {/* MODE: FORGOT PASSWORD - REQUEST RESET */}
        {mode === 'forgot-request' && (
          <>
            <form className={styles.form} onSubmit={handleForgotRequest}>
              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="reset-email">
                  Account email
                </label>
                <div className={styles.inputWrapper}>
                  <span className={styles.inputIcon} aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="4" width="20" height="16" rx="2" />
                      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                    </svg>
                  </span>
                  <input
                    id="reset-email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    defaultValue={email}
                    autoComplete="email"
                    required
                    maxLength={254}
                    placeholder="name@example.com"
                    className={styles.input}
                    disabled={busy}
                  />
                </div>
              </div>

              <button type="submit" className={styles.primaryButton} disabled={busy}>
                Send reset email
              </button>
            </form>

            <div className={styles.secondaryActions}>
              <button
                type="button"
                className={styles.mutedLinkButton}
                onClick={() => {
                  setMode('forgot-verify');
                  setNotice('');
                  setFailure('');
                }}
                disabled={busy}
              >
                Already have a recovery token? Enter token
              </button>

              <button
                type="button"
                className={styles.linkButton}
                onClick={() => {
                  setMode('signin');
                  setNotice('');
                  setFailure('');
                }}
                disabled={busy}
              >
                Back to sign in
              </button>
            </div>
          </>
        )}

        {/* MODE: FORGOT PASSWORD - VERIFY RECOVERY TOKEN */}
        {mode === 'forgot-verify' && (
          <>
            <form className={styles.form} onSubmit={handleForgotVerify}>
              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="reset-token">
                  Recovery token
                </label>
                <div className={styles.inputWrapper}>
                  <span className={styles.inputIcon} aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 2l-2 2m-1.5 1.5L16 7l-2-2m-4.5 4.5L5 14l-3 7 7-3 4.5-4.5" />
                    </svg>
                  </span>
                  <input
                    id="reset-token"
                    name="token_hash"
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    defaultValue={tokenHash}
                    autoComplete="off"
                    required
                    maxLength={256}
                    placeholder="Paste recovery token from email"
                    className={styles.input}
                    disabled={busy}
                  />
                </div>
              </div>

              <button type="submit" className={styles.primaryButton} disabled={busy}>
                Verify token
              </button>
            </form>

            <div className={styles.secondaryActions}>
              <button
                type="button"
                className={styles.mutedLinkButton}
                onClick={() => {
                  setMode('forgot-request');
                  setNotice('');
                  setFailure('');
                }}
                disabled={busy}
              >
                Request a new token
              </button>

              <button
                type="button"
                className={styles.linkButton}
                onClick={() => {
                  setMode('signin');
                  setNotice('');
                  setFailure('');
                }}
                disabled={busy}
              >
                Back to sign in
              </button>
            </div>
          </>
        )}

        {/* MODE: FORGOT PASSWORD - SET NEW PASSWORD */}
        {mode === 'forgot-password' && (
          <>
            <form className={styles.form} onSubmit={handleSetNewPassword}>
              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="new-password">
                  New Password
                </label>
                <div className={styles.inputWrapper}>
                  <span className={styles.inputIcon} aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  </span>
                  <input
                    id="new-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="new-password"
                    required
                    minLength={12}
                    maxLength={72}
                    placeholder="At least 12 characters"
                    className={`${styles.input} ${styles.inputWithToggle}`}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className={styles.toggleButton}
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    disabled={busy}
                  >
                    {showPassword ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
                        <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
                        <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
                        <line x1="2" y1="2" x2="22" y2="22" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
                <p className={styles.hintText}>Use a password of at least 12 characters.</p>
              </div>

              <button type="submit" className={styles.primaryButton} disabled={busy}>
                Save new password
              </button>
            </form>

            <div className={styles.secondaryActions}>
              <button
                type="button"
                className={styles.linkButton}
                onClick={() => {
                  setMode('signin');
                  setNotice('');
                  setFailure('');
                }}
                disabled={busy}
              >
                Back to sign in
              </button>
            </div>
          </>
        )}

        <div
          style={{
            marginTop: '1.25rem',
            paddingTop: '0.9rem',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            justifyContent: 'center',
            gap: '1rem',
            fontSize: '0.78rem',
            color: '#9d99aa',
          }}
        >
          <a href="/privacy" style={{ color: 'var(--nb-muted)', textDecoration: 'none' }}>
            Privacy Policy
          </a>
          <span aria-hidden="true">·</span>
          <a href="/terms" style={{ color: 'var(--nb-muted)', textDecoration: 'none' }}>
            Terms of Service
          </a>
        </div>
      </main>
      </div>
    </div>
  );
}
