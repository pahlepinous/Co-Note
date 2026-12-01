'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/use-auth';
import {
  getAuthErrorMessage,
  registerWithEmail,
  signInWithGoogle,
} from '@/lib/firebase/auth';
import { useFieldValidation } from '../use-field-validation';

export default function RegisterPage() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { invalid, onFieldBlur, syncFieldIfTouched, onFormInvalid, validateForm } =
    useFieldValidation<'name' | 'email' | 'password'>();

  useEffect(() => {
    if (!loading && user && !submitting && !googleLoading) {
      router.replace('/notebooks');
    }
  }, [loading, user, submitting, googleLoading, router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validateForm(event.currentTarget, ['name', 'email', 'password'])) {
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      await registerWithEmail(email.trim(), password, displayName.trim());
      router.replace('/notebooks');
    } catch (err) {
      setError(getAuthErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setGoogleLoading(true);
    try {
      await signInWithGoogle();
      router.replace('/notebooks');
    } catch (err) {
      setError(getAuthErrorMessage(err));
    } finally {
      setGoogleLoading(false);
    }
  }

  const isBusy = submitting || googleLoading;

  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-10 bg-slate-50">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-900/8 shadow-sm p-6 sm:p-8">
        <div className="mb-6 text-center">
          <Link href="/" className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-primary text-primary-foreground font-bold text-lg mb-3">
            C
          </Link>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Buat Akun CoNote
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Mulai kelola notebook dan belajar bareng
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        <form method="POST" noValidate onSubmit={handleSubmit} onInvalidCapture={onFormInvalid} className="space-y-4">
          <div className="field min-w-0">
            <label
              htmlFor="register-name"
              className="block text-sm font-medium text-slate-700 mb-1.5"
            >
              Nama Lengkap
            </label>
            <input
              id="register-name"
              name="name"
              type="text"
              autoComplete="name"
              enterKeyHint="next"
              required
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                syncFieldIfTouched('name', e.currentTarget);
              }}
              onBlur={onFieldBlur('name')}
              aria-invalid={invalid.name ? 'true' : 'false'}
              aria-describedby={invalid.name ? 'register-name-error' : undefined}
              disabled={isBusy}
              className="auth-input min-h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:opacity-60"
              placeholder="Nama kamu"
            />
            <p id="register-name-error" className="error-msg">
              Nama lengkap wajib diisi.
            </p>
          </div>

          <div className="field min-w-0">
            <label
              htmlFor="register-email"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Email
            </label>
            <span id="register-email-hint" className="block text-xs text-slate-500 mb-1.5">
              Format: kamu@contoh.com
            </span>
            <input
              id="register-email"
              name="email"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                syncFieldIfTouched('email', e.currentTarget);
              }}
              onBlur={onFieldBlur('email')}
              aria-invalid={invalid.email ? 'true' : 'false'}
              aria-describedby={
                invalid.email ? 'register-email-hint register-email-error' : 'register-email-hint'
              }
              disabled={isBusy}
              className="auth-input min-h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:opacity-60"
              placeholder="kamu@contoh.com"
            />
            <p id="register-email-error" className="error-msg">
              Masukkan alamat email yang valid (contoh: kamu@contoh.com).
            </p>
          </div>

          <div className="field min-w-0">
            <label
              htmlFor="register-password"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Kata Sandi
            </label>
            <span id="register-password-hint" className="block text-xs text-slate-500 mb-1.5">
              Minimal 6 karakter
            </span>
            <div className="relative">
              <input
                id="register-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                enterKeyHint="done"
                required
                minLength={6}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  syncFieldIfTouched('password', e.currentTarget);
                }}
                onBlur={onFieldBlur('password')}
                aria-invalid={invalid.password ? 'true' : 'false'}
                aria-describedby={
                  invalid.password
                    ? 'register-password-hint register-password-error'
                    : 'register-password-hint'
                }
                disabled={isBusy}
                className="auth-input min-h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white pl-3.5 pr-16 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:opacity-60"
                placeholder="Minimal 6 karakter"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                disabled={isBusy}
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-9 min-w-11 rounded-md px-2.5 py-1 text-xs font-medium text-slate-500 hover:text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
              >
                {showPassword ? 'Tutup' : 'Lihat'}
              </button>
            </div>
            <p id="register-password-error" className="error-msg">
              Kata sandi harus terdiri dari minimal 6 karakter.
            </p>
          </div>

          <button
            type="submit"
            disabled={isBusy}
            className="pressable min-h-11 w-full rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90 disabled:opacity-60 disabled:pointer-events-none"
          >
            {submitting ? 'Membuat akun...' : 'Buat Akun'}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-200" />
          <span className="text-xs font-medium text-slate-500">atau</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={isBusy}
          className="min-h-11 w-full inline-flex items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-slate-50 active:scale-[0.97] disabled:opacity-60 disabled:pointer-events-none"
        >
          <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
          </svg>
          {googleLoading ? 'Menghubungkan...' : 'Daftar dengan Google'}
        </button>

        <p className="mt-6 text-center text-sm text-slate-600">
          Sudah punya akun?{' '}
          <Link
            href="/login"
            className="inline-block py-1.5 font-semibold text-indigo-600 hover:text-indigo-700"
          >
            Masuk
          </Link>
        </p>
      </div>
    </main>
  );
}
