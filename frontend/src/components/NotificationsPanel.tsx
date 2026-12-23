import { formatDateTime } from '@/utils/formatDate';
import { formatPTStageText } from '@/utils/ptStageLabels';
import { LoadState } from './common/LoadState';
import { useCallback, useState, useEffect, useRef } from 'react';
import axios from '@/utils/axiosConfig';
import { Card } from './ui/card';
import { Button } from './ui/button';
import { Bell, CheckCircle2, AlertTriangle, Info, X, Clock } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from './ui/sheet';

interface Notification {
  _id: string;
  type: 'ASSIGNMENT' | 'STAGE_TRANSITION' | 'REASSIGNMENT' | 'ALERT' | 'ORDER_COMPLETED' | 'STRICT_APPROVAL_REQUESTED' | 'STRICT_APPROVAL_RESOLVED';
  message: string;
  jobId?: string;
  createdAt: string;
  isRead: boolean;
}

export function NotificationsPanel() {
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const isAdmin = user.role === 'admin' || user.designation === 'Admin';
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [countLoaded, setCountLoaded] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread' | 'approval'>('all');
  const [strictApprovals, setStrictApprovals] = useState<any[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const loaded = useRef(false);
  const listRequest = useRef(0);
  const countRequest = useRef(0);
  const refreshUnreadCount = useCallback(async () => {
    const requestId = ++countRequest.current;
    try {
      const { data } = await axios.get('/notifications/unread-count');
      if (requestId === countRequest.current && data.success && Number.isSafeInteger(data.count) && data.count >= 0) {
        setUnreadCount(data.count);
        setCountLoaded(true);
      }
    } catch {
      // Keep the last known count if a background refresh fails.
    }
  }, []);
  const refresh = useCallback(async () => {
    const requestId = ++listRequest.current;
    // The badge must not depend on the list or approval requests succeeding.
    void refreshUnreadCount();
    if (!loaded.current) setLoading(true);
    setLoadError('');
    try {
      const [list, approvals] = await Promise.all([
        axios.get(isAdmin ? '/notifications/admin' : '/notifications'),
        isAdmin ? axios.get('/strict-approvals') : Promise.resolve({data: []})
      ]);
      if (requestId !== listRequest.current) return;
      setNotifications(list.data.notifications || []);
      if (Number.isSafeInteger(list.data.unreadCount) && list.data.unreadCount >= 0) {
        countRequest.current += 1;
        setUnreadCount(list.data.unreadCount);
        setCountLoaded(true);
      }
      setStrictApprovals(Array.isArray(approvals.data) ? approvals.data : approvals.data.data || []);
      loaded.current = true;
    } catch { if (requestId === listRequest.current) setLoadError('Notifications could not be refreshed.'); }
    finally { if (requestId === listRequest.current) setLoading(false); }
  }, [isAdmin, refreshUnreadCount]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 30000);
    const updateNotifications = () => { void refresh(); };
    const onVisible = () => { if (document.visibilityState === 'visible') updateNotifications(); };
    window.addEventListener('focus', updateNotifications);
    window.addEventListener('notifications-updated', updateNotifications);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', updateNotifications);
      window.removeEventListener('notifications-updated', updateNotifications);
      document.removeEventListener('visibilitychange', onVisible);
      countRequest.current += 1;
      listRequest.current += 1;
    };
  }, [refresh, refreshUnreadCount]);

  const markAsRead = async (id: string) => {
    if (notifications.find(n => n._id === id)?.isRead) return;
    try {
      await axios.put(`/notifications/${id}/read`, {}, { withCredentials: true, headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
      setNotifications(current => current.map(n => n._id === id ? { ...n, isRead: true } : n));
    } catch (err) {
      setLoadError("Unable to mark notification as read.");
    }
  };

  const markAllAsRead = async () => {
    try {
      await axios.put(`/notifications/mark-read`, {}, { withCredentials: true, headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
      setNotifications(current => current.map(n => ({ ...n, isRead: true })));
    } catch (err) {
      setLoadError("Unable to mark notifications as read.");
    }
  };

  const removeNotification = async (id: string) => {
    try {
      await axios.delete(`/notifications/${id}`, { withCredentials: true, headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
      setNotifications(current => current.filter(n => n._id !== id));
    } catch (err) {
      setLoadError("Unable to remove notification.");
    }
  };

  const handleResolveApproval = async (e: React.MouseEvent, id: string, notificationId: string, approved: boolean) => {
    e.stopPropagation();
    try {
      const action = approved ? 'approve' : 'reject';
      if (!window.confirm(`Are you sure you want to ${action} this strict approval request?`)) return;

      const res = await axios.post(`/strict-approvals/${id}/resolve`, {
        approved,
        adminComments: approved ? "Approved from Notifications Panel" : "Rejected from Notifications Panel"
      }, { withCredentials: true, headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });

      if (res.data.success) {
        // Refresh strict approvals and remove this notification
        void refresh();
        removeNotification(notificationId);
      }
    } catch (err) {
      console.error("Error resolving approval:", err);
      alert("Failed to resolve request. You might not have permission.");
    }
  };

  const getIcon = (type: string) => {
    switch (type) {
      case 'success':
        return <CheckCircle2 className="w-5 h-5 text-green-600" />;
      case 'warning':
        return <AlertTriangle className="w-5 h-5 text-yellow-600" />;
      case 'error':
        return <AlertTriangle className="w-5 h-5 text-red-600" />;
      default:
        return <Info className="w-5 h-5 text-blue-600" />;
    }
  };

  const getBackgroundColor = (type: string) => {
    switch (type) {
      case 'success':
        return 'bg-green-50';
      case 'warning':
        return 'bg-yellow-50';
      case 'error':
        return 'bg-red-50';
      default:
        return 'bg-blue-50';
    }
  };

  return (
    <Sheet onOpenChange={open => { if (open) void refresh(); }}>
      <SheetTrigger asChild>
        <button type="button" aria-label="Notifications" aria-description={countLoaded ? `${unreadCount} unread notification${unreadCount !== 1 ? 's' : ''}` : undefined} title={countLoaded ? `${unreadCount} unread notification${unreadCount !== 1 ? 's' : ''}` : 'Notifications'} className="app-notification-trigger text-gray-600 hover:bg-gray-50 rounded-lg">
          <Bell className="w-5 h-5" aria-hidden="true" />
          {countLoaded && (
            <span data-slot="notification-unread-count" data-unread={unreadCount > 0} aria-hidden="true" className="app-notification-count">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      </SheetTrigger>
      <SheetContent className="w-full sm:max-w-md bg-white border-l-0 sm:rounded-l-[2rem] shadow-[-20px_0_60px_-15px_rgba(0,0,0,0.1)] p-0 flex flex-col" aria-describedby={undefined}>
        <div className="p-6 pb-4 border-b border-slate-100 flex-shrink-0 bg-gradient-to-b from-slate-50 to-white sm:rounded-tl-[2rem]">
          <SheetHeader className="mb-6">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-blue-100 text-blue-600 rounded-xl">
                <Bell className="w-6 h-6" />
              </div>
              <div>
                <SheetTitle className="text-xl text-slate-800">Notifications</SheetTitle>
                <p className="text-sm text-slate-500 font-medium mt-0.5">
                  {unreadCount} unread notification{unreadCount !== 1 ? 's' : ''}
                </p>
              </div>
            </div>
          </SheetHeader>

          <div className="app-notification-filters flex items-center justify-between">
            <div className="flex bg-slate-100 p-1 rounded-lg">
              <button 
                onClick={() => setFilter('all')}
                className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${filter === 'all' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                All
              </button>
              <button 
                onClick={() => setFilter('unread')}
                className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors flex items-center gap-1.5 ${filter === 'unread' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                Unread
                {unreadCount > 0 && (
                  <span className="bg-blue-100 text-blue-600 text-[10px] px-1.5 py-0.5 rounded-full font-bold">
                    {unreadCount}
                  </span>
                )}
              </button>
              {isAdmin && (
                <button 
                  onClick={() => setFilter('approval')}
                  className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${filter === 'approval' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                >
                  Approval
                </button>
              )}
            </div>
            
            {unreadCount > 0 && (
              <Button variant="ghost" size="sm" onClick={markAllAsRead} className="text-blue-600 hover:text-blue-700 hover:bg-blue-50">
                Mark all as read
              </Button>
            )}
          </div>
        </div>
        
        <div className="flex-1 overflow-y-auto p-6 pt-4 space-y-3 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-200 [&::-webkit-scrollbar-thumb]:rounded-full hover:[&::-webkit-scrollbar-thumb]:bg-gray-300">
            {loading || loadError ? <LoadState loading={loading} error={loadError} onRetry={refresh} subject="notifications" /> : notifications.filter(n => {
              if (filter === 'all') return true;
              if (filter === 'unread') return !n.isRead;
              if (filter === 'approval') return n.type === 'STRICT_APPROVAL_REQUESTED' || n.message.includes('Strict Approval');
              return true;
            }).length === 0 ? (
              <div className="text-center py-12">
                <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
                  <CheckCircle2 className="w-8 h-8 text-slate-300" />
                </div>
                <p className="text-slate-500 font-medium">No {filter === 'unread' ? 'unread ' : filter === 'approval' ? 'approval ' : ''}notifications</p>
                <p className="text-slate-400 text-sm mt-1">You're all caught up!</p>
              </div>
            ) : (
              notifications.filter(n => {
                if (filter === 'all') return true;
                if (filter === 'unread') return !n.isRead;
                if (filter === 'approval') return n.type === 'STRICT_APPROVAL_REQUESTED' || n.message.includes('Strict Approval');
                return true;
              }).map((notification) => {
              const isStrictApproval = notification.message.includes('Strict Approval Required');
              const approvalReq = isStrictApproval 
                ? strictApprovals.find(req => notification.message.includes(req.jobId) || (req.unitId && notification.message.includes(req.unitId))) 
                : null;

              return (
                <Card 
                  key={notification._id}
                  className={`group relative overflow-hidden transition-all duration-200 hover:shadow-md hover:border-blue-300 ${
                    !notification.isRead ? 'border-l-4 border-l-blue-600 bg-blue-50/50' : 'bg-white'
                  }`}
                >
                  <div className="p-4 flex items-start gap-4">
                    <div className={`flex-shrink-0 p-3 rounded-xl ${!notification.isRead ? 'bg-blue-600' : 'bg-slate-100'}`}>
                      <Bell className={`w-5 h-5 ${!notification.isRead ? 'text-white' : 'text-slate-400'}`} />
                    </div>
                    
                    <div className="flex-1 min-w-0 pr-8">
                      <div className="mb-2">
                        <h4 className={`text-sm font-semibold ${!notification.isRead ? 'text-blue-900' : 'text-slate-700'}`}>
                          {formatPTStageText(notification.message)}
                        </h4>
                      </div>
                      
                      <div className="flex flex-wrap items-center justify-between gap-y-2 mt-2">
                        <span className="text-xs text-slate-400 whitespace-nowrap flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          {formatDateTime(new Date(notification.createdAt))}
                        </span>

                        {!notification.isRead && (
                          <Button 
                            variant="ghost" 
                            size="sm" 
                            className="h-7 px-2 text-xs text-blue-600 hover:bg-blue-100 hover:text-blue-700 opacity-0 group-hover:opacity-100 transition-opacity"
                            onClick={(e) => {
                              e.stopPropagation();
                              markAsRead(notification._id);
                            }}
                            title="Mark as read"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
                            Mark read
                          </Button>
                        )}
                      </div>
                      
                      {approvalReq && (approvalReq.status === 'Pending' || approvalReq.status === 'pending') ? (
                        <div className="mt-3 pt-3 border-t border-blue-100 flex items-center gap-2">
                          <Button 
                            size="sm" 
                            onClick={(e) => handleResolveApproval(e, approvalReq._id, notification._id, true)}
                            className="bg-orange-600 hover:bg-orange-700 text-white flex-1 h-8 text-xs font-bold shadow-sm"
                          >
                            Approve Unit
                          </Button>
                          <Button 
                            size="sm" 
                            variant="outline"
                            onClick={(e) => handleResolveApproval(e, approvalReq._id, notification._id, false)}
                            className="border-red-200 text-red-600 hover:bg-red-50 flex-1 h-8 text-xs font-bold"
                          >
                            Reject
                          </Button>
                        </div>
                      ) : isStrictApproval ? (
                        <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-center">
                          <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-3 py-1 rounded-full uppercase tracking-wider">
                            {approvalReq ? `Status: ${approvalReq.status}` : 'Request No Longer Available'}
                          </span>
                        </div>
                      ) : null}
                    </div>

                    {!(approvalReq && (approvalReq.status === 'Pending' || approvalReq.status === 'pending')) && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          removeNotification(notification._id);
                        }}
                        className="absolute top-2 right-2 p-1.5 hover:bg-red-50 rounded-md text-slate-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                        aria-label="Remove notification" title="Remove"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </Card>
              );
            }))}
          </div>
      </SheetContent>
    </Sheet>
  );
}
