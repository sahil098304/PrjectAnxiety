import { useEffect, useState } from 'react';
import { Lock, ShieldCheck, UserPlus, LogIn, ArrowRight } from 'lucide-react';
import {
  ApiError,
  claimAdminAccount,
  fetchAdminStatus,
  loginAdmin,
  loginStudent,
  registerStudent,
} from '../lib/api';
import { unlockAudio } from '../lib/sound';
import type { AdminAuthStatus, AuthResponse, UserRole } from '../types';

interface AuthPortalProps {
  initialPortal?: UserRole;
  onAuthenticated: (auth: AuthResponse) => void;
}

export function AuthPortal({
  initialPortal = 'student',
  onAuthenticated,
}: AuthPortalProps) {
  const [portal, setPortal] = useState<UserRole>(initialPortal);
  const [studentMode, setStudentMode] = useState<'login' | 'register'>('login');

  // Student form fields
  const [studentEmail, setStudentEmail] = useState('');
  const [studentPassword, setStudentPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [studentUniversityId, setStudentUniversityId] = useState('');
  const [department, setDepartment] = useState('');

  // Admin form fields & bootstrap state
  const [adminStatus, setAdminStatus] = useState<AdminAuthStatus | null>(null);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminFullName, setAdminFullName] = useState('Main University Administrator');
  const [adminPassword, setAdminPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchAdminStatus()
      .then((status) => {
        if (active) setAdminStatus(status);
      })
      .catch(() => {
        if (active) {
          setAdminStatus({ env_passcode_configured: false, admin_claimed: false });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const switchPortal = (next: UserRole) => {
    setPortal(next);
    setError(null);
  };

  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await unlockAudio();
      const result =
        studentMode === 'register'
          ? await registerStudent({
              full_name: fullName,
              student_id: studentUniversityId,
              email: studentEmail,
              department,
              password: studentPassword,
            })
          : await loginStudent({
              email: studentEmail,
              password: studentPassword,
            });
      onAuthenticated(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to authenticate.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await unlockAudio();
      const isFirstRunClaim =
        adminStatus &&
        !adminStatus.env_passcode_configured &&
        !adminStatus.admin_claimed;

      const result = isFirstRunClaim
        ? await claimAdminAccount({
            full_name: adminFullName,
            email: adminEmail,
            password: adminPassword,
          })
        : await loginAdmin({
            email: adminEmail,
            password: adminPassword,
          });
      onAuthenticated(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const isFirstRunClaim =
    adminStatus &&
    !adminStatus.env_passcode_configured &&
    !adminStatus.admin_claimed;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            CampusVoice
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => switchPortal('student')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                portal === 'student' ? 'text-blue-700 underline underline-offset-4' : ''
              }`}
            >
              Student Portal
            </button>
            <button
              type="button"
              onClick={() => switchPortal('admin')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                portal === 'admin' ? 'text-blue-700 underline underline-offset-4' : ''
              }`}
            >
              Administrator Console
            </button>
          </nav>
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => switchPortal(portal === 'student' ? 'admin' : 'student')}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {portal === 'student' ? 'Switch to Admin' : 'Switch to Student'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
        <section className="lg:col-span-6 space-y-8 pt-2">
          <div className="space-y-4">
            <p className="text-xs font-medium text-blue-700 tracking-wide">
              University Student Affairs &amp; Operations
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 text-balance leading-tight">
              Real-time complaint intake and live administrator resolution.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Submit campus facility, academic, IT, or administrative issues directly to the
              main university administration desk. Every submission and status update
              synchronizes instantaneously across connected portals.
            </p>
          </div>

          <div className="border-t border-slate-200 pt-8 space-y-6">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                01. Direct WebSocket Dispatch
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Verified submissions commit to SQLite first and stream immediately to the
                authenticated administrator console without page reloads.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                02. Isolated Student &amp; Admin Channels
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Authenticated Socket.IO rooms ensure students receive live updates only for
                their own cases while administrators oversee the full university queue.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                03. Automatic Reconnection Recovery
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                If a connection drops, the portal reconnects automatically and synchronizes
                any complaints or status changes recorded while offline.
              </p>
            </div>
          </div>
        </section>

        <section className="lg:col-span-6">
          <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 max-w-xl lg:ml-auto">
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md mb-6">
              <button
                type="button"
                onClick={() => switchPortal('student')}
                className={`py-2 px-3 text-sm font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  portal === 'student'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Student Portal
              </button>
              <button
                type="button"
                onClick={() => switchPortal('admin')}
                className={`py-2 px-3 text-sm font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  portal === 'admin'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Administrator
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-5 px-4 py-3 rounded-md border border-red-200 bg-red-50 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            {portal === 'student' ? (
              <div>
                <div className="flex items-center justify-between gap-4 mb-6">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-slate-900">
                      {studentMode === 'login'
                        ? 'Student Sign In'
                        : 'Student Registration'}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      {studentMode === 'login'
                        ? 'Access your complaint submissions and live status feed'
                        : 'Create your university student account to file complaints'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setStudentMode(studentMode === 'login' ? 'register' : 'login');
                      setError(null);
                    }}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                  >
                    {studentMode === 'login' ? 'Register instead' : 'Sign in instead'}
                  </button>
                </div>

                <form onSubmit={handleStudentSubmit} className="space-y-4">
                  {studentMode === 'register' && (
                    <>
                      <div>
                        <label
                          htmlFor="student-name"
                          className="block text-xs font-medium text-slate-700 mb-1.5"
                        >
                          Full Name
                        </label>
                        <input
                          id="student-name"
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Ayesha Siddiqui"
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label
                            htmlFor="student-uid"
                            className="block text-xs font-medium text-slate-700 mb-1.5"
                          >
                            University Student ID
                          </label>
                          <input
                            id="student-uid"
                            type="text"
                            required
                            value={studentUniversityId}
                            onChange={(e) => setStudentUniversityId(e.target.value)}
                            placeholder="STU-2026-0412"
                            className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="student-dept"
                            className="block text-xs font-medium text-slate-700 mb-1.5"
                          >
                            Department
                          </label>
                          <input
                            id="student-dept"
                            type="text"
                            required
                            value={department}
                            onChange={(e) => setDepartment(e.target.value)}
                            placeholder="Computer Science"
                            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  <div>
                    <label
                      htmlFor="student-email"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      University Email
                    </label>
                    <input
                      id="student-email"
                      type="email"
                      required
                      value={studentEmail}
                      onChange={(e) => setStudentEmail(e.target.value)}
                      placeholder="student@university.edu"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="student-password"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      Password
                    </label>
                    <input
                      id="student-password"
                      type="password"
                      required
                      minLength={6}
                      value={studentPassword}
                      onChange={(e) => setStudentPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full mt-2 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    {studentMode === 'register' ? (
                      <UserPlus className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <LogIn className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>
                      {loading
                        ? 'Authenticating...'
                        : studentMode === 'register'
                        ? 'Create Student Account'
                        : 'Sign In to Student Portal'}
                    </span>
                  </button>
                </form>
              </div>
            ) : (
              <div>
                <div className="mb-6">
                  <div className="flex items-center gap-2 text-xs font-medium text-blue-700 mb-1">
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    <span>Restricted Administration Access</span>
                  </div>
                  <h2 className="font-display text-xl font-semibold text-slate-900">
                    {isFirstRunClaim
                      ? 'Set Up Administrator Account'
                      : 'Administrator Console Sign In'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {isFirstRunClaim
                      ? 'First-run setup: claim the main administrator console to begin monitoring live complaints.'
                      : adminStatus?.env_passcode_configured
                      ? 'Sign in with your configured administrator passcode.'
                      : 'Sign in with your administrator credentials to access the live dashboard.'}
                  </p>
                </div>

                <form onSubmit={handleAdminSubmit} className="space-y-4">
                  {isFirstRunClaim && (
                    <div>
                      <label
                        htmlFor="admin-name"
                        className="block text-xs font-medium text-slate-700 mb-1.5"
                      >
                        Administrator Name
                      </label>
                      <input
                        id="admin-name"
                        type="text"
                        required
                        value={adminFullName}
                        onChange={(e) => setAdminFullName(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>
                  )}

                  {!adminStatus?.env_passcode_configured && (
                    <div>
                      <label
                        htmlFor="admin-email"
                        className="block text-xs font-medium text-slate-700 mb-1.5"
                      >
                        Administrator Email
                      </label>
                      <input
                        id="admin-email"
                        type="email"
                        required
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        placeholder="admin@university.edu"
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="admin-password"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      {adminStatus?.env_passcode_configured
                        ? 'Administrator Passcode'
                        : isFirstRunClaim
                        ? 'Create Administrator Password'
                        : 'Password'}
                    </label>
                    <input
                      id="admin-password"
                      type="password"
                      required
                      minLength={isFirstRunClaim ? 8 : 1}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder={
                        isFirstRunClaim ? 'Minimum 8 characters' : 'Enter password'
                      }
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full mt-2 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <Lock className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {loading
                        ? 'Verifying...'
                        : isFirstRunClaim
                        ? 'Claim Administrator Console'
                        : 'Enter Live Admin Dashboard'}
                    </span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </form>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
