import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { apiRequest, setAuthToken } from '../api/client.ts';
import { AppSettings, AuthUser } from '../shared/types.ts';

interface LoginPageProps {
  requiresBootstrap: boolean;
  onAuthenticated: (user: AuthUser, settings: AppSettings) => void;
}

export function LoginPage({ requiresBootstrap, onAuthenticated }: LoginPageProps) {
  const [isBootstrap, setIsBootstrap] = useState(requiresBootstrap);
  const [username, setUsername] = useState(requiresBootstrap ? 'super_it' : '');
  const [fullName, setFullName] = useState('SUPER USER IT');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{
        user: AuthUser;
        token: string;
        settings: AppSettings;
      }>('/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({ username, fullName, email, password }),
      });
      setAuthToken(res.token);
      setIsBootstrap(false);
      onAuthenticated(res.user, res.settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Initialization failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{
        user: AuthUser;
        token: string;
        settings: AppSettings;
      }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
        <div className="bg-[#17365D] px-6 py-5 text-white">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-6 h-6 shrink-0" />
            <div>
              <h1 className="text-xl font-bold tracking-tight">PHIFA Stock Management</h1>
              <p className="text-xs text-slate-200 mt-0.5">
                Centralized Internal Inventory & Operations Console
              </p>
            </div>
          </div>
        </div>

        <div className="p-6">
          {isBootstrap ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Initial Setup: Super User IT Account
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Create the primary protected Super User IT administrator credentials to secure this installation.
                </p>
              </div>

              {error && (
                <div className="p-3 text-sm text-[#C84B4B] bg-[#C84B4B]/10 border border-[#C84B4B]/30 rounded-md">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Admin Username
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#17365D]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#17365D]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Email (Optional)
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="it@phifa.local"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#17365D]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Password (min. 8 characters)
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#17365D]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Confirm Password
                </label>
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#17365D]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#112947] rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {loading ? 'Initializing...' : 'Initialize Super User IT & Sign In'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Sign In</h2>
                <p className="text-sm text-slate-600 mt-1">
                  Enter your PHIFA operator credentials to access the centralized inventory system. Initial Super User IT username: <span className="font-mono font-semibold text-slate-800">super_it</span>.
                </p>
              </div>

              {error && (
                <div className="p-3 text-sm text-[#C84B4B] bg-[#C84B4B]/10 border border-[#C84B4B]/30 rounded-md">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Username
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#17365D]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#17365D]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#112947] rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {loading ? 'Signing In...' : 'Sign In'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
