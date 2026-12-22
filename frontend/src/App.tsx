import { FormAccessibility } from './components/common/FormAccessibility';
import { canLeave, resetRoute } from './utils/useRouteState';
import { useState, useEffect } from 'react';
import { LoginPage } from './components/LoginPage';
import { AdminLayout } from './components/admin/AdminLayout';
import { EntryOperatorLayout } from './components/entry/EntryOperatorLayout';
import { TesterLayout } from './components/tester/TesterLayout';
import { HeatingOperatorLayout } from './components/heating/HeatingOperatorLayout';
import { Toaster, toast } from 'sonner';
import { ReportPage } from './pages/ReportPage';
import { AdminReportViewPage } from './pages/AdminReportViewPage';
import axios from './utils/axiosConfig';

export interface User {
  id: string;
  name: string;
  employeeId: string;
  email?: string; // Made optional as we login with employeeId
  role: 'admin' | 'entry-operator' | 'core-tester' | 'secondary-tester' | 'after-primary-tester' | 'final-tester' | 'pt-tester' | 'pt-pretester' | 'heating_operator';
  department?: string;
  departments?: string[];
  designation?: string;
}

export default function App() {
  const [user, setUser] = useState<User | null>(() => {
    try {
      return JSON.parse(localStorage.getItem('user') || 'null');
    } catch {
      return null;
    }
  });
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    const handleSessionExpired = () => {
      setUser(null);
      window.location.reload();
    };
    window.addEventListener('session-expired', handleSessionExpired);

    // Sync current user session with backend so departments array is up to date
    axios.get('/auth/check-auth')
      .then(res => {
        if (res.data?.isAuthenticated && res.data?.user) {
          const latestUser = res.data.user;
          const updated = { ...latestUser, name: latestUser.fullName };
          localStorage.setItem('user', JSON.stringify(updated));
          setUser(updated);
        } else {
          localStorage.removeItem('user');
          localStorage.removeItem('token');
          setUser(null);
        }
      })
      .catch(() => setUser(null))
      .finally(() => setCheckingSession(false));

    return () => window.removeEventListener('session-expired', handleSessionExpired);
  }, []);

  const handleLogin = (userData: User) => {
    Object.keys(localStorage).forEach(key => {
      if (key.endsWith('_activeView')) {
        localStorage.removeItem(key);
      }
    });
    const linkedRole = new URL(location.href).searchParams.get('role');
    if (linkedRole && linkedRole !== userData.role) resetRoute(userData.role);
    localStorage.setItem('user', JSON.stringify(userData));
    setUser(userData);
  };

  const handleLogout = async () => {
    if (!await canLeave()) return;
    try {
      await axios.post('/auth/logout');
      localStorage.removeItem('user');
      localStorage.removeItem('token');
      sessionStorage.clear();
      resetRoute();
      setUser(null);
    } catch {
      toast.error('Logout failed. Please try again.');
    }
  };

  const handleSwitchRole = async (newRole: User['role']) => {
    if (!user || !await canLeave()) return;
    resetRoute(newRole);
    localStorage.setItem(`${newRole}_activeView`, 'home');
    const updatedUser = { ...user, role: newRole };
    localStorage.setItem('user', JSON.stringify(updatedUser));
    setUser(updatedUser);
  };

  // Manual route for the Report Page (accessible without strict tester login depending on needs)
  if (window.location.pathname.startsWith('/report/')) {
    return (
      <>
        <ReportPage />
        <Toaster richColors toastOptions={{ style: { fontSize: '14px' } }} position="bottom-right" />
      </>
    );
  }

  if (checkingSession) {
    return <div role="status" className="p-8 text-center">Checking session...</div>;
  }

  if (!user) {
    return <LoginPage onLogin={handleLogin} />;
  }

  // Admin/Operator/Tester Protected Route for Reports
  const isReportPath = window.location.pathname.startsWith('/admin/report/');
  const isAuthorizedRole = user && [
    'admin', 
    'entry-operator', 
    'core-tester', 
    'secondary-tester', 
    'after-primary-tester', 
    'final-tester', 
    'pt-tester',
    'pt-pretester',
    'heating_operator'
  ].includes(user.role);

  if (isReportPath && isAuthorizedRole) {
    return (
      <>
        <AdminReportViewPage />
        <Toaster richColors toastOptions={{ style: { fontSize: '14px' } }} position="bottom-right" />
      </>
    );
  }

  // Route based on user role
  if (user.role === 'admin') {
    return (
      <>
        <FormAccessibility /><AdminLayout user={user} onLogout={handleLogout} />
        <Toaster richColors toastOptions={{ style: { fontSize: '14px' } }} position="bottom-right" />
      </>
    );
  }

  if (user.role === 'entry-operator') {
    return (
      <>
        <FormAccessibility /><EntryOperatorLayout user={user} onLogout={handleLogout} />
        <Toaster richColors toastOptions={{ style: { fontSize: '14px' } }} position="bottom-right" />
      </>
    );
  }

  if (['core-tester', 'secondary-tester', 'after-primary-tester', 'final-tester', 'pt-tester', 'pt-pretester'].includes(user.role)) {
    return (
      <>
        <FormAccessibility /><TesterLayout user={user} onLogout={handleLogout} onSwitchRole={handleSwitchRole} />
        <Toaster richColors toastOptions={{ style: { fontSize: '14px' } }} position="bottom-right" />
      </>
    );
  }

  if (user.role === 'heating_operator') {
    return (
      <>
        <HeatingOperatorLayout user={user} onLogout={handleLogout} />
        <Toaster richColors toastOptions={{ style: { fontSize: '14px' } }} position="bottom-right" />
      </>
    );
  }

  return (
    <>
      <LoginPage onLogin={handleLogin} />
      <Toaster />
    </>
  );
}
