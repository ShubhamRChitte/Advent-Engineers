import React, { useState } from 'react';
import {
  Usb,
  FolderOpen,
  Network,
  Cable,
  Hand,
  Trash2,
  Copy,
  Edit,
  CheckCircle2,
  Unplug,
  MapPin,
  FileText,
  Download,
} from 'lucide-react';
import { MachineProfile, ConnectionType, TARGET_FORM_LABELS, CONNECTION_TYPE_LABELS } from '../../types';
import { useProfileStore } from '../../store/useProfileStore';
import { cn } from '../../lib/utils';
import { toast } from 'sonner';

const CONNECTION_ICONS: Record<ConnectionType, React.ReactNode> = {
  serial: <Usb className="h-3.5 w-3.5" />,
  'file-watcher': <FolderOpen className="h-3.5 w-3.5" />,
  'modbus-tcp': <Network className="h-3.5 w-3.5" />,
  'tcp-stream': <Cable className="h-3.5 w-3.5" />,
  manual: <Hand className="h-3.5 w-3.5" />,
};

const CONN_BADGE_COLORS: Record<ConnectionType, string> = {
  serial: 'bg-orange-50 text-orange-700 border-orange-200',
  'file-watcher': 'bg-blue-50 text-blue-700 border-blue-200',
  'modbus-tcp': 'bg-purple-50 text-purple-700 border-purple-200',
  'tcp-stream': 'bg-teal-50 text-teal-700 border-teal-200',
  manual: 'bg-gray-50 text-gray-600 border-gray-200',
};

interface ProfileCardProps {
  profile: MachineProfile;
  onEdit: (profile: MachineProfile) => void;
}

const ProfileCard: React.FC<ProfileCardProps> = ({ profile, onEdit }) => {
  const { deleteProfile, setActiveProfile, duplicateProfile, connectionStatuses } = useProfileStore();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const status = connectionStatuses[profile.id];
  const isConnected = status?.connected ?? false;

  const handleDelete = () => {
    if (confirmDelete) {
      deleteProfile(profile.id);
      toast.success(`Profile "${profile.profileName}" deleted`);
      setConfirmDelete(false);
    } else {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
    }
  };

  const handleExport = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(profile, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    const safeName = profile.profileName.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    downloadAnchor.setAttribute('download', `${safeName}.advent-bridge.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    toast.success(`Exported "${profile.profileName}" JSON`);
  };

  return (
    <div
      className={cn(
        'bg-white rounded-xl border shadow-sm flex flex-col transition-all duration-150',
        profile.isActive ? 'border-[#003a70]/30' : 'border-gray-200',
        'hover:shadow-md'
      )}
    >
      {/* Card header */}
      <div className="px-4 pt-4 pb-3 border-b border-gray-100">
        <div className="flex items-start justify-between gap-2">
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-[#1a1a1a] truncate leading-tight">
              {profile.profileName}
            </h3>
            <p className="text-xs text-[#64748b] mt-0.5 truncate">{profile.machineType}</p>
          </div>
          {/* Active indicator */}
          <div
            className={cn(
              'flex-shrink-0 flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium',
              profile.isActive
                ? 'bg-green-100 text-green-700'
                : 'bg-gray-100 text-gray-500'
            )}
          >
            {profile.isActive ? (
              <><CheckCircle2 className="h-3 w-3" /> Active</>
            ) : (
              <><Unplug className="h-3 w-3" /> Inactive</>
            )}
          </div>
        </div>

        {/* Badges row */}
        <div className="flex items-center gap-1.5 mt-2.5 flex-wrap">
          {/* Connection type */}
          <span
            className={cn(
              'inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium',
              CONN_BADGE_COLORS[profile.connection.type]
            )}
          >
            {CONNECTION_ICONS[profile.connection.type]}
            {CONNECTION_TYPE_LABELS[profile.connection.type]}
          </span>
          {/* Target form */}
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#003a70]/20 bg-[#003a70]/5 text-[#003a70] text-[11px] font-medium">
            <MapPin className="h-3 w-3" />
            {TARGET_FORM_LABELS[profile.targetForm]}
          </span>
        </div>
      </div>

      {/* Stats */}
      <div className="px-4 py-3 flex items-center gap-4">
        <div className="flex items-center gap-1.5 text-xs text-[#64748b]">
          <FileText className="h-3.5 w-3.5" />
          <span>{profile.mappings.length} field{profile.mappings.length !== 1 ? 's' : ''} mapped</span>
        </div>
        {isConnected && (
          <div className="flex items-center gap-1.5 text-xs text-green-600">
            <span className="w-1.5 h-1.5 rounded-full bg-green-500 inline-block" />
            Connected
          </div>
        )}
      </div>

      {/* Action row */}
      <div className="px-4 pb-4 flex items-center gap-2 flex-wrap">
        {/* Active toggle */}
        <button
          onClick={() => {
            if (!profile.isActive && profile.connection.type === 'modbus-tcp') {
              toast.error('Modbus register polling is not implemented. Use a supported export or text stream.');
              return;
            }
            setActiveProfile(profile.id, !profile.isActive);
            toast.success(
              profile.isActive
                ? `Profile "${profile.profileName}" deactivated`
                : `Profile "${profile.profileName}" activated`
            );
          }}
          className={cn(
            'flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors',
            profile.isActive
              ? 'border-orange-200 text-orange-700 hover:bg-orange-50'
              : 'border-green-200 text-green-700 hover:bg-green-50'
          )}
        >
          {profile.isActive ? 'Deactivate' : 'Activate'}
        </button>

        <button
          onClick={() => onEdit(profile)}
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-medium text-[#64748b] hover:bg-gray-50 transition-colors"
        >
          <Edit className="h-3.5 w-3.5" />
          Edit
        </button>

        <button
          onClick={handleExport}
          title="Export profile JSON to share with another PC"
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors"
        >
          <Download className="h-3.5 w-3.5 text-slate-500" />
          Export
        </button>

        <button
          onClick={() => {
            duplicateProfile(profile.id);
            toast.success('Profile duplicated');
          }}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors"
        >
          <Copy className="h-3.5 w-3.5 text-slate-500" />
          Dupe
        </button>

        <button
          onClick={handleDelete}
          className={cn(
            'flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors',
            confirmDelete
              ? 'border-red-300 bg-red-50 text-red-700'
              : 'border-gray-200 text-[#64748b] hover:bg-red-50 hover:text-red-600 hover:border-red-200'
          )}
        >
          <Trash2 className="h-3.5 w-3.5" />
          {confirmDelete ? 'Confirm' : 'Delete'}
        </button>
      </div>
    </div>
  );
};

export default ProfileCard;
