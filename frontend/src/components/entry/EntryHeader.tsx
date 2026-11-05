import { Bell, LogOut, Menu } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { NotificationsPanel } from '../NotificationsPanel';
import { User } from '../../App';

interface EntryHeaderProps {
  user: User;
  onLogout: () => void;
  onMenuClick?: () => void;
  menuOpen?: boolean;
}

export function EntryHeader({ user, onLogout, onMenuClick, menuOpen = false }: EntryHeaderProps) {
  return (
    <header className="app-responsive-header bg-white border-b border-gray-200 shadow-sm">
      <div className="app-header-row">
        <div className="app-header-leading">
          <button type="button" onClick={onMenuClick} aria-label="Open navigation menu" aria-expanded={menuOpen} className="app-mobile-menu hover:bg-slate-100 touch-manipulation">
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h1 className="app-responsive-title text-[#003a70] font-semibold">Entry Operator Panel</h1>
            <p className="app-header-subtitle text-sm text-gray-600">Create orders and manage core assignments</p>
          </div>
        </div>
        
        <div className="app-header-actions">
          <NotificationsPanel />
          
          <div className="app-header-profile items-center">
            <div className="text-right max-w-32">
              <p className="text-sm">{user?.name || user?.employeeId || 'User'}</p>
              <p className="text-xs text-gray-500">Entry Operator</p>
            </div>
            <div className="app-header-avatar rounded-full bg-gradient-to-br from-[#003a70] to-[#005a9c] flex items-center justify-center text-white">
              {(user?.name || user?.employeeId || 'U').charAt(0).toUpperCase()}
            </div>
          </div>

          <Button variant="outline" size="sm" onClick={onLogout} aria-label="Log out" className="app-header-logout border-gray-300 hover:bg-gray-50">
            <LogOut className="app-header-logout-icon w-4 h-4" />
            <span className="app-header-logout-label">Logout</span>
          </Button>
        </div>
      </div>
    </header>
  );
}
