import { WorkflowBreadcrumbs } from '../common/WorkflowBreadcrumbs';
import { useRouteState } from '../../utils/useRouteState';
import { useState } from 'react';
import { User } from '../../App';
import { EntrySidebar } from './EntrySidebar';
import { EntryHeader } from './EntryHeader';
import { EntryDashboard } from './EntryDashboard';
import { VendorManagement } from './VendorManagement';
import { OrderManagementModule } from './OrderManagementModule';
import { OrdersListViewEnhanced } from './OrdersListViewEnhanced';
import { ReportsModule } from './ReportsModule';
import { EmployeeManagement } from '../admin/EmployeeManagement';
import { ResponsiveSidebar } from '../common/ResponsiveSidebar';

interface EntryOperatorLayoutProps {
  user: User;
  onLogout: () => void;
}

export function EntryOperatorLayout({ user, onLogout }: EntryOperatorLayoutProps) {
  const [activeView, setActiveView] = useRouteState("view", "dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const renderView = () => {
    switch (activeView) {
      case 'dashboard':
        return <EntryDashboard onAddOrder={() => setActiveView('add-order')} onManageVendors={() => setActiveView('vendors')} />;
      case 'add-order':
        return <OrderManagementModule />;
      case 'orders-list':
        return <OrdersListViewEnhanced userRole={user.role} />;
      case 'vendors':
        return <VendorManagement />;
      case 'reports':
        return <ReportsModule />;
      case 'employees':
        return <EmployeeManagement />;
      default:
        return <EntryDashboard onAddOrder={() => setActiveView('add-order')} onManageVendors={() => setActiveView('vendors')} />;
    }
  };

  return (
    <div className="app-shell flex h-screen bg-slate-50">
      <ResponsiveSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} collapsed={sidebarCollapsed} onToggleCollapse={() => setSidebarCollapsed(value => !value)}>
        <EntrySidebar activeView={activeView} setActiveView={setActiveView} />
      </ResponsiveSidebar>
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <EntryHeader user={user} onLogout={onLogout} onMenuClick={() => setSidebarOpen(true)} menuOpen={sidebarOpen} />
        <main className="app-main-content flex-1 min-w-0 overflow-y-auto bg-slate-50">
          <WorkflowBreadcrumbs />
          {renderView()}
        </main>
      </div>
    </div>
  );
}
