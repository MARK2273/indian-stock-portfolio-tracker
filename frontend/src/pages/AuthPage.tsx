import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { BarChart3, AlertCircle } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { extractApiErrorMessage } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export function AuthPage() {
  const { user, login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email, password);
      } else {
        await register(email, password, name || undefined);
      }
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Authentication failed.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#e39f14] border-b-2 bg-accent text-accent-ink">
            <BarChart3 className="h-5 w-5" />
          </span>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink">ArthaLedger</h1>
            <p className="text-xs font-medium text-muted">
              Indian Equity Portfolio Tracker &amp; Historical Sell Simulator
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{mode === 'login' ? 'Sign in to your ledger' : 'Create your account'}</CardTitle>
            <CardDescription>
              Track real NSE &amp; BSE equity purchases and simulate historical sell outcomes using
              genuine exchange EOD prices from TejHQ.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="mb-4 grid grid-cols-2 gap-1 rounded-full border-[1.5px] border-border bg-bg p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`rounded-full py-1.5 transition-[background-color,color] duration-150 ${
                  mode === 'login' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`rounded-full py-1.5 transition-[background-color,color] duration-150 ${
                  mode === 'register' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'
                }`}
              >
                Create Account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div className="space-y-1.5">
                  <label htmlFor="name" className="text-xs font-medium text-ink">
                    Full Name
                  </label>
                  <Input
                    id="name"
                    type="text"
                    placeholder="Ayush Mehta"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="email" className="text-xs font-medium text-ink">
                  Email Address
                </label>
                <Input
                  id="email"
                  type="email"
                  required
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="password" className="text-xs font-medium text-ink">
                  Password
                </label>
                <Input
                  id="password"
                  type="password"
                  required
                  minLength={8}
                  placeholder="Minimum 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-md border border-loss/30 bg-loss-bg px-3 py-2 text-xs text-loss">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting
                  ? 'Authenticating...'
                  : mode === 'login'
                    ? 'Sign In'
                    : 'Create Portfolio Account'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <p className="text-center text-xs text-muted">
          Analytics only — no live broker connections or order execution. Historical data sourced
          from TejHQ Indian Markets &amp; Yahoo Finance fallback.
        </p>
      </div>
    </div>
  );
}
