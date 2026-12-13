import React from 'react';
import {
  PlugZap,
  LayoutDashboard,
  Database,
  Activity,
  Settings,
  Radio,
  ChevronRight,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { ViewType } from '../../App';
import { useProfileStore } from '../../store/useProfileStore';

interface NavItem {
  id: ViewType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const navItems: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'profiles', label: 'Machine Profiles', icon: Database },
  { id: 'live-monitor', label: 'Live Monitor', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
];

interface SidebarProps {
  activeView: ViewType;
  onNavigate: (view: ViewType) => void;
}

const Sidebar: React.FC<SidebarProps> = ({ activeView, onNavigate }) => {
  const { profiles, wsPort } = useProfileStore();
  const activeCount = profiles.filter((p) => p.isActive).length;

  return (
    <aside className="w-64 min-w-[16rem] h-screen bg-white border-r border-slate-200 flex flex-col flex-shrink-0 select-none shadow-xs">
      {/* Brand Header */}
      <div className="px-5 py-5 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#003a70] flex items-center justify-center flex-shrink-0 shadow-xs">
            <PlugZap className="h-5 w-5 text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 leading-none mb-1">
              Advent Engineers
            </div>
            <div className="text-base font-bold text-[#003a70] leading-tight truncate">
              Machine Link
            </div>
            <div className="text-[11px] text-slate-500 leading-none mt-0.5">
              Testing Bridge Studio
            </div>
          </div>
        </div>
      </div>

      {/* Nav items */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        <div className="px-3 pb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Navigation
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onNavigate(item.id)}
              className={cn(
                'w-full h-10 flex items-center gap-3 px-3.5 rounded-lg text-sm font-medium transition-all text-left whitespace-nowrap',
                isActive
                  ? 'bg-[#003a70] text-white shadow-xs font-semibold'
                  : 'text-slate-600 hover:bg-slate-100/80 hover:text-[#003a70]'
              )}
            >
              <Icon
                className={cn(
                  'h-4 w-4 flex-shrink-0',
                  isActive ? 'text-white' : 'text-slate-400 group-hover:text-[#003a70]'
                )}
              />
              <span className="flex-1 truncate">{item.label}</span>
              {item.id === 'profiles' && activeCount > 0 && (
                <span
                  className={cn(
                    'text-[10px] font-bold px-1.5 py-0.5 rounded-full',
                    isActive
                      ? 'bg-white/20 text-white'
                      : 'bg-emerald-100 text-emerald-800'
                  )}
                >
                  {activeCount}
                </span>
              )}
              {isActive && (
                <ChevronRight className="h-4 w-4 text-white/70 flex-shrink-0" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer / Bridge Status */}
      <div className="p-4 border-t border-slate-200 bg-slate-50/70">
        <div className="px-3 py-2.5 rounded-lg bg-white border border-slate-200/80 shadow-2xs space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-600 font-medium flex items-center gap-1.5">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              Bridge Active
            </span>
            <span className="text-[11px] font-mono font-bold text-slate-700">
              :{wsPort}
            </span>
          </div>
          <div className="text-[11px] text-slate-400 flex items-center justify-between pt-1 border-t border-slate-100">
            <span>Desktop Agent</span>
            <span className="font-semibold text-slate-600">v1.0.0</span>
          </div>
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;
