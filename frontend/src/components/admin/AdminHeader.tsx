import { useState, useEffect } from 'react';
import { Bell, LogOut, PlusCircle, Menu } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { User } from '../../App';
import { NotificationsPanel } from '../NotificationsPanel';
import axios from '@/utils/axiosConfig';

interface AdminHeaderProps {
  user: User;
  onLogout: () => void;
  onNotificationClick?: () => void;
  onAddOrderClick?: () => void;
  onMenuClick?: () => void;
  menuOpen?: boolean;
}

export function AdminHeader({ user, onLogout, onNotificationClick, onAddOrderClick, onMenuClick, menuOpen = false }: AdminHeaderProps) {
  const [unreadCount, setUnreadCount] = useState<number>(0);

  const fetchUnreadCount = async () => {
    try {
      const token = localStorage.getItem('token');
      const response = await axios.get(`/notifications/unread-count`, {
        withCredentials: true,
        headers: {
          'Authorization': token ? `Bearer ${token}` : ''
        }
      });
      if (response.data.success) {
        setUnreadCount(response.data.count);
      }
    } catch (error) {
      console.error("Error fetching unread count:", error);
    }
  };

  useEffect(() => {
    fetchUnreadCount();
    // Poll for unread count every 30 seconds for the header badge
    const interval = setInterval(fetchUnreadCount, 30000);
    return () => clearInterval(interval);
  }, []);

  return (
    <header className="app-responsive-header bg-white border-b border-gray-200 shadow-sm relative z-30">
      <div className="app-header-row">
        <div className="app-header-leading">
          <button type="button" onClick={onMenuClick} aria-label="Open navigation menu" aria-expanded={menuOpen} className="app-mobile-menu hover:bg-slate-100 touch-manipulation">
            <Menu className="h-5 w-5" />
          </button>
          <div>
            <h1 className="app-responsive-title text-[#003a70] font-semibold">ADVENT ENGINEERS</h1>
            <p className="app-header-subtitle text-sm text-gray-600">Testing Panel</p>
          </div>
        </div>
        
        <div className="app-header-actions">
          <button 
            type="button"
            className="relative p-2 text-gray-600 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer group" 
            onClick={(e) => {
              e.preventDefault();
              if (onAddOrderClick) onAddOrderClick();
            }}
            title="Add Order"
            aria-label="Add Order"
          >
            <PlusCircle className="w-5 h-5 group-hover:scale-110 transition-transform" />
          </button>
          
          <NotificationsPanel />
          
          <div className="app-header-profile items-center">
            <div className="text-right max-w-32">
              <p className="text-sm font-medium">{user?.name || user?.employeeId || 'Admin'}</p>
              <p className="text-xs text-gray-500">Administrator</p>
            </div>
            <div className="app-header-avatar rounded-full bg-gradient-to-br from-[#003a70] to-[#005a9c] flex items-center justify-center text-white font-semibold shadow-inner">
              {(user?.name || user?.employeeId || 'A').charAt(0).toUpperCase()}
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={onLogout}
            aria-label="Log out"
            className="app-header-logout border-gray-200 hover:bg-gray-50 hover:text-red-600 transition-colors"
          >
            <LogOut className="app-header-logout-icon w-4 h-4" />
            <span className="app-header-logout-label">Logout</span>
          </Button>
        </div>
      </div>
    </header>
  );
}
