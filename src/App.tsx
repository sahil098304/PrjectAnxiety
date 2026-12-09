import { useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthPortal } from './components/AuthPortal';
import { StudentPortal } from './components/StudentPortal';
import type { AuthResponse, User, UserRole } from './types';

function getInitialPortalFromUrl(): UserRole {
  if (typeof window === 'undefined') return 'student';
  const params = new URLSearchParams(window.location.search);
  return params.get('portal') === 'admin' ? 'admin' : 'student';
}

export default function App() {
  // Keep auth token strictly in React memory for per-window session isolation
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);

  const handleAuthenticated = (auth: AuthResponse) => {
    setToken(auth.token);
    setUser(auth.user);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
  };

  if (!token || !user) {
    return (
      <AuthPortal
        initialPortal={getInitialPortalFromUrl()}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (user.role === 'admin') {
    return (
      <AdminDashboard token={token} user={user} onLogout={handleLogout} />
    );
  }

  return <StudentPortal token={token} user={user} onLogout={handleLogout} />;
}
