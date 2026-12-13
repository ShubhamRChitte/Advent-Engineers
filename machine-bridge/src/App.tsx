import React, { useState, useEffect } from 'react';
import { Toaster } from 'sonner';
import { useProfileStore } from './store/useProfileStore';
import Sidebar from './components/layout/Sidebar';
import Header from './components/layout/Header';
import Dashboard from './components/dashboard/Dashboard';
import ProfileList from './components/profiles/ProfileList';
import LiveMonitor from './components/live/LiveMonitor';
import Settings from './components/settings/Settings';
import { toast } from 'sonner';

export type ViewType = 'dashboard' | 'profiles' | 'live-monitor' | 'settings';

const App: React.FC = () => {
  const [activeView, setActiveView] = useState<ViewType>('dashboard');
  const profiles = useProfileStore((state) => state.profiles);
  const autoDispatch = useProfileStore((state) => state.autoDispatch);

  useEffect(() => {
    const ipc = (window as any).electronAPI;
    const status = ipc?.on('hardware:status', (_: unknown, data: any) => {
      useProfileStore.getState().setConnectionStatus(data.profileId, data);
      if (data.error) toast.error(data.error, { id: data.profileId });
    });
    const readings = ipc?.on('reading:dispatched', (_: unknown, data: any) => {
      useProfileStore.getState().addLiveReading({ ...data, id: data.readingId || crypto.randomUUID() });
    });
    return () => { status?.(); readings?.(); };
  }, []);

  useEffect(() => {
    (window as any).electronAPI?.invoke('ipc:set-auto-dispatch', autoDispatch);
  }, [autoDispatch]);

  // Synchronize active hardware daemons with Electron main process in background
  useEffect(() => {
    const activeProfiles = profiles.filter((p) => p.isActive);
    if ((window as any).electronAPI?.invoke) {
      (window as any).electronAPI
        .invoke('ipc:sync-active-profiles', activeProfiles)
        .catch(() => {});
    }
  }, [profiles]);

  const renderView = () => {
    switch (activeView) {
      case 'dashboard':
        return <Dashboard onNavigate={setActiveView} />;
      case 'profiles':
        return <ProfileList />;
      case 'live-monitor':
        return <LiveMonitor />;
      case 'settings':
        return <Settings />;
      default:
        return <Dashboard onNavigate={setActiveView} />;
    }
  };

  return (
    <div className="flex h-screen bg-slate-50 text-slate-900 overflow-hidden font-sans antialiased">
      <Sidebar activeView={activeView} onNavigate={setActiveView} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <Header activeView={activeView} />
        <main className="flex-1 overflow-y-auto p-6 sm:p-8">
          {renderView()}
        </main>
      </div>
      <Toaster position="top-right" richColors />
    </div>
  );
};

export default App;
