import { LogOut, LayoutDashboard, Menu } from 'lucide-react';
import { Button } from '../ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { NotificationsPanel } from '../NotificationsPanel';
import { User } from '../../App';

interface TesterHeaderProps {
  user: User;
  onLogout: () => void;
  onSwitchRole?: ((newRole: User['role']) => void) | undefined;
  onMenuClick?: () => void;
  menuOpen?: boolean;
}

export function TesterHeader({ user, onLogout, onSwitchRole, onMenuClick, menuOpen = false }: TesterHeaderProps) {
  const getTesterType = () => {
    switch (user.role) {
      case 'core-tester':
        return 'Core Testing';
      case 'secondary-tester':
        return 'Secondary Testing';
      case 'after-primary-tester':
        return 'Primary Testing';
      case 'final-tester':
        return 'CT Final Test';
      case 'pt-tester':
        return 'PT Final Testing';
      case 'pt-pretester':
        return 'PT Pretesting';
      case 'heating_operator':
        return 'Heating Operator';
      default:
        return 'Testing';
    }
  };

  const deptRoleMap: { [key: string]: { role: User['role']; label: string } } = {
    'Core Test': { role: 'core-tester', label: 'Core Testing' },
    'Secondary Test': { role: 'secondary-tester', label: 'Secondary Testing' },
    'Primary Test': { role: 'after-primary-tester', label: 'Primary Testing' },
    'Final Test': { role: 'final-tester', label: 'CT Final Test' },
    'PT Test': { role: 'pt-tester', label: 'PT Final Testing' },
    'PT Pretest': { role: 'pt-pretester', label: 'PT Pretesting' },
    'Heating': { role: 'heating_operator', label: 'Heating Operator' }
  };

  const allTestingDepts = ['Core Test', 'Secondary Test', 'Primary Test', 'Final Test', 'PT Test', 'PT Pretest', 'Heating'];

  const parseDepartments = (usr: User): string[] => {
    let depts: string[] = [];
    if (Array.isArray(usr.departments) && usr.departments.length > 0) {
      depts = usr.departments;
    } else if (typeof usr.department === 'string' && usr.department.trim()) {
      depts = usr.department.split(',').map(d => d.trim()).filter(Boolean);
    } else if (Array.isArray(usr.department)) {
      depts = usr.department;
    }
    return Array.from(new Set(depts));
  };

  const userDepts = parseDepartments(user);
  const isAdmin = user.role === 'admin' || user.designation === 'Admin';
  
  // Admin gets access to all testing panels. Regular employees get access STRICTLY to their assigned departments.
  const deptsToUse = isAdmin ? allTestingDepts : (userDepts.length > 0 ? userDepts : allTestingDepts);

  const availableDashboards = deptsToUse
    .map(d => deptRoleMap[d])
    .filter((d): d is { role: User['role']; label: string } => Boolean(d));

  return (
    <header className="app-responsive-header tester-header bg-white border-b border-gray-200 shadow-sm">
      <div className="app-header-row">
        <div className="app-header-leading">
          <button type="button" onClick={onMenuClick} aria-label="Open navigation menu" aria-expanded={menuOpen} className="app-mobile-menu hover:bg-slate-100 touch-manipulation">
            <Menu className="h-5 w-5" />
          </button>
          <div>
            <h1 className="app-responsive-title text-[#003a70] font-bold flex items-center gap-2">
              {getTesterType()} Panel
            </h1>
            <p className="app-header-subtitle text-sm text-gray-600">Perform transformer testing procedures</p>
          </div>

          {availableDashboards.length > 1 && onSwitchRole && (
            <div className="app-role-switcher">
              <label htmlFor="tester-panel" className="app-role-switcher-label">Switch panel</label>
              <Select value={user.role} onValueChange={value => onSwitchRole(value as User['role'])}>
                <SelectTrigger id="tester-panel" aria-label="Switch testing panel" className="app-role-switcher-trigger">
                  <LayoutDashboard className="app-role-switcher-icon" aria-hidden="true" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start" sideOffset={4} collisionPadding={12} className="app-role-switcher-menu">
                  {availableDashboards.map(d => (
                    <SelectItem key={d.role} value={d.role} className="app-role-switcher-option">
                      {d.label} Panel
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        
        <div className="app-header-actions">
          <NotificationsPanel />
          
          <div className="app-header-profile items-center">
            <div className="text-right max-w-32">
              <p className="text-sm font-semibold text-gray-800">{user?.name || user?.employeeId || 'User'}</p>
              {onSwitchRole ? (
                <div className="flex items-center justify-end gap-1 mt-0.5">
                  <span className="text-[11px] font-medium text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                    {getTesterType()}
                  </span>
                </div>
              ) : (
                <p className="text-xs text-gray-500">{getTesterType()}</p>
              )}
            </div>
            <div className="app-header-avatar rounded-full bg-gradient-to-br from-[#003a70] to-[#005a9c] flex items-center justify-center text-white font-bold">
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
