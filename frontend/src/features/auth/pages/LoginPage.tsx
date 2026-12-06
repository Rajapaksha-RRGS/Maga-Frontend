import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, Clock } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import magaLogo from '../../../assets/maga-logo-47321F1221-seeklogo.com.png';
import ThemeToggle from '../../../components/ThemeToggle';
import InstallAppButton from '../../../components/InstallAppButton';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isSessionExpired = searchParams.get('expired') === '1';

  const [tenant, setTenant] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!tenant.trim() || !username.trim() || !password) {
      setError('All fields are required.');
      return;
    }

    setIsSubmitting(true);
    try {
      await login(tenant, username, password);
      
      const stored = localStorage.getItem('les_auth_user');
      if (stored) {
        const u = JSON.parse(stored) as { role?: string };
        if (u.role === 'super_admin') {
          navigate('/super-admin', { replace: true });
        } else if (u.role === 'admin') {
          navigate('/admin', { replace: true });
        } else {
          navigate('/supervisor', { replace: true });
        }
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Login failed. Please try again.';
      setError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    // Page shell — bg-slate-50 / dark:bg-obsidian-950, full viewport
    <div className="relative min-h-screen bg-slate-50 dark:bg-obsidian-950 flex flex-col items-center justify-center px-4 py-12 transition-colors">
      {/* Top-right theme switcher */}
      <div className="absolute top-4 right-4">
        <ThemeToggle showLabel />
      </div>

      {/* Login card — bg-white / dark:bg-obsidian-900, border, no shadow */}
      <div className="w-full max-w-sm bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-xl px-6 py-8">

        {/* Product identity */}
        <div className="flex flex-col items-center gap-2 mb-6">
          <img
            src={magaLogo}
            alt="MäGA Logo"
            className="w-36 h-auto object-contain mb-1 dark:brightness-125"
          />
          <div className="text-center">
            <h1 className="text-sm font-medium tracking-[0.14em] uppercase text-slate-700 dark:text-zinc-200">
              Labour Entry System
            </h1>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">Sign in to your account</p>
          </div>
        </div>

        {/* Session expired notice */}
        {isSessionExpired && !error && (
          <div className="flex items-start gap-2 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-3 py-2.5 mb-4">
            <Clock size={16} className="text-amber-600 dark:text-amber-400 mt-0.5 flex-shrink-0" />
            <p className="text-sm text-amber-800 dark:text-amber-200">Your session has expired. Please sign in again.</p>
          </div>
        )}

        {/* Error banner */}
        {error && (
          <div className="flex items-start gap-2 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3 py-2.5 mb-4">
            <AlertCircle size={16} className="text-rose-500 dark:text-rose-400 mt-0.5 flex-shrink-0" />
            <p className="text-sm text-rose-700 dark:text-rose-200">{error}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">

          {/* Company field */}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="login-tenant"
              className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide"
            >
              Company
            </label>
            <input
              id="login-tenant"
              type="text"
              autoComplete="organization"
              placeholder="e.g. maga"
              value={tenant}
              onChange={(e) => setTenant(e.target.value)}
              disabled={isSubmitting}
              className="w-full px-4 py-3 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-850 text-slate-800 dark:text-zinc-50 font-medium text-sm min-h-[52px] focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-colors placeholder:text-slate-400 dark:placeholder:text-zinc-500 placeholder:font-normal disabled:bg-slate-100 dark:disabled:bg-obsidian-900 disabled:text-slate-400 dark:disabled:text-zinc-600"
            />
            <p className="text-xs text-slate-400 dark:text-zinc-500">
              Your company's short name — shown in the URL (e.g.&nbsp;<span className="font-mono">maga</span>)
            </p>
          </div>

          {/* Username field */}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="login-username"
              className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide"
            >
              Username
            </label>
            <input
              id="login-username"
              type="text"
              autoComplete="username"
              placeholder="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={isSubmitting}
              className="w-full px-4 py-3 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-850 text-slate-800 dark:text-zinc-50 font-medium text-sm min-h-[52px] focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-colors placeholder:text-slate-400 dark:placeholder:text-zinc-500 placeholder:font-normal disabled:bg-slate-100 dark:disabled:bg-obsidian-900 disabled:text-slate-400 dark:disabled:text-zinc-600"
            />
          </div>

          {/* Password field */}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="login-password"
              className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide"
            >
              Password
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isSubmitting}
              className="w-full px-4 py-3 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-850 text-slate-800 dark:text-zinc-50 font-medium text-sm min-h-[52px] focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-colors placeholder:text-slate-400 dark:placeholder:text-zinc-500 placeholder:font-normal disabled:bg-slate-100 dark:disabled:bg-obsidian-900 disabled:text-slate-400 dark:disabled:text-zinc-600"
            />
          </div>

          {/* Submit button */}
          <button
            id="login-submit"
            type="submit"
            disabled={isSubmitting}
            className="w-full bg-blue-700 hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500 text-white font-medium rounded-lg min-h-[52px] px-4 transition-colors active:bg-blue-800 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-obsidian-900 disabled:bg-slate-100 dark:disabled:bg-obsidian-850 disabled:text-slate-400 dark:disabled:text-zinc-600 disabled:cursor-not-allowed mt-2 cursor-pointer"
          >
            {isSubmitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <InstallAppButton variant="login" />

        {/* Dev hint — remove before production */}
        <div className="mt-6 pt-4 border-t border-slate-100 dark:border-obsidian-700">
          <p className="text-xs text-slate-400 dark:text-zinc-500 text-center font-medium uppercase tracking-wide mb-2">
            Dev credentials
          </p>
          <div className="flex flex-col gap-1 text-xs text-slate-400 dark:text-zinc-500 font-mono">
            <span>maga / admin / admin123 → admin</span>
            <span>maga / supervisor1 / sup123 → supervisor</span>
          </div>
        </div>
      </div>
    </div>
  );
}
