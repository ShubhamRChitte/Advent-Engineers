import { useState } from 'react';
import { User } from '../../App';
import { HeatingDashboard } from './HeatingDashboard';
import { ImageWithFallback } from '../figma/ImageWithFallback';
import logoImage from 'figma:asset/9d5dbd3020690d903579eb3ff66bac216cd36f83.png';
import { Zap, LogOut, Flame, Menu } from 'lucide-react';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { NotificationsPanel } from '../NotificationsPanel';
import { ResponsiveSidebar } from '../common/ResponsiveSidebar';

interface HeatingOperatorLayoutProps {
  user: User;
  onLogout: () => void;
}

const menuItems = [
  { id: 'ct-heating', label: 'CT Heating', icon: Zap },
  { id: 'pt-heating', label: 'PT Heating', icon: Flame },
];

export function HeatingOperatorLayout({ user, onLogout }: HeatingOperatorLayoutProps) {
  const [activeView, setActiveView] = useState<'ct-heating' | 'pt-heating'>('ct-heating');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  return (
    <div className="app-shell flex h-screen bg-gray-50">
      {/* Sidebar */}
      <ResponsiveSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} collapsed={sidebarCollapsed} onToggleCollapse={() => setSidebarCollapsed(value => !value)}>
      <aside className="w-full h-full bg-white border-r border-gray-200 flex flex-col shadow-sm">
        <div className="app-sidebar-brand border-b border-gray-200">
          <ImageWithFallback
            src={logoImage}
            alt="Advent Engineers"
            className="w-full h-auto"
          />
        </div>

        <div className="app-sidebar-identity px-4 py-3 border-b border-gray-100 bg-orange-50">
          <p className="text-xs font-semibold text-orange-700 uppercase tracking-wider">Heating Operator</p>
          <p className="text-sm font-medium text-gray-800 mt-0.5 truncate">{user?.name || user?.employeeId || 'Operator'}</p>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                id={`heating-nav-${item.id}`}
                aria-label={item.label}
                title={item.label}
                onClick={() => setActiveView(item.id as 'ct-heating' | 'pt-heating')}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
                  isActive ? 'bg-orange-600 text-white' : 'text-gray-700 hover:bg-orange-50'
                }`}
              >
                <Icon className="w-5 h-5 flex-shrink-0" />
                <span className="text-sm font-medium text-left leading-snug flex-1">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>
      </ResponsiveSidebar>

      {/* Main content */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <header className="app-responsive-header bg-white border-b border-gray-200">
          <div className="app-header-row">
            <div className="app-header-leading">
              <button type="button" onClick={() => setSidebarOpen(true)} aria-label="Open navigation menu" aria-expanded={sidebarOpen} className="app-mobile-menu hover:bg-slate-100 touch-manipulation">
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <h1 className="app-responsive-title font-bold text-[#003a70]">
                  {activeView === 'ct-heating' ? 'CT Heating Records' : 'PT Heating Records'}
                </h1>
                <p className="app-header-subtitle text-sm text-gray-600">Heating Operator Dashboard</p>
              </div>
            </div>
            <div className="app-header-actions">
              <NotificationsPanel />
              <div className="app-header-profile items-center">
                <div className="text-right">
                  <p className="text-sm">{user?.name || user?.employeeId || 'Operator'}</p>
                  <p className="text-xs text-gray-500">Heating Operator</p>
                </div>
                <div className="app-header-avatar rounded-full bg-gradient-to-br from-[#003a70] to-[#005a9c] flex items-center justify-center text-white">
                  {(user?.name || user?.employeeId || 'H').charAt(0).toUpperCase()}
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={onLogout} aria-label="Log out" className="app-header-logout border-gray-300 hover:bg-gray-50">
                <LogOut className="app-header-logout-icon w-4 h-4" />
                <span className="app-header-logout-label">Logout</span>
              </Button>
            </div>
          </div>
        </header>

        <main className="app-main-content flex-1 min-w-0 overflow-y-auto bg-gray-50/50">
          <HeatingDashboard user={user} activeView={activeView} />
        </main>
      </div>
    </div>
  );
}
