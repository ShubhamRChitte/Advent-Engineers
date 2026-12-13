import React, { useState, useRef } from 'react';
import { Plus, Search, SlidersHorizontal, Database, Upload, Sparkles, Check } from 'lucide-react';
import { useProfileStore } from '../../store/useProfileStore';
import { MachineProfile, TargetForm, TARGET_FORM_LABELS } from '../../types';
import { MACHINE_PRESETS } from '../../data/machinePresets';
import ProfileCard from './ProfileCard';
import MachineWizard from '../wizard/MachineWizard';
import { toast } from 'sonner';

const FILTER_OPTIONS: { label: string; value: TargetForm | 'all' }[] = [
  { label: 'All Forms', value: 'all' },
  { label: 'Core Testing', value: 'CORE_TESTING' },
  { label: 'Secondary Testing', value: 'SECONDARY_TESTING' },
  { label: 'Primary Testing', value: 'PRIMARY_TESTING' },
  { label: 'Final Testing', value: 'FINAL_TESTING' },
  { label: 'PT Testing', value: 'PT_TESTING' },
];

const ProfileList: React.FC = () => {
  const { profiles, importProfile, addProfile } = useProfileStore();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<TargetForm | 'all'>('all');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<MachineProfile | null>(null);
  const [presetsModalOpen, setPresetsModalOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (!parsed.profileName || !parsed.connection) {
          toast.error('Invalid profile JSON format');
          return;
        }
        importProfile(parsed);
        toast.success(`Profile "${parsed.profileName}" imported successfully!`);
      } catch {
        toast.error('Failed to parse JSON file');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const filtered = profiles.filter((p) => {
    const matchSearch =
      search.trim() === '' ||
      p.profileName.toLowerCase().includes(search.toLowerCase()) ||
      p.machineType.toLowerCase().includes(search.toLowerCase());
    const matchFilter = filter === 'all' || p.targetForm === filter;
    return matchSearch && matchFilter;
  });

  const handleEdit = (profile: MachineProfile) => {
    setEditingProfile(profile);
    setWizardOpen(true);
  };

  const handleWizardClose = () => {
    setWizardOpen(false);
    setEditingProfile(null);
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-6">
      {/* Toolbar */}
      <div className="flex items-center gap-3 flex-wrap">
        {/* New profile button */}
        <button
          onClick={() => { setEditingProfile(null); setWizardOpen(true); }}
          className="flex items-center gap-2 px-4 py-2.5 bg-[#003a70] text-white text-sm font-semibold rounded-lg hover:bg-[#002a50] transition-colors shadow-xs"
        >
          <Plus className="h-4 w-4" />
          New Machine Profile
        </button>

        {/* Machine Presets Library button */}
        <button
          onClick={() => setPresetsModalOpen(true)}
          className="flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 text-[#003a70] text-sm font-semibold rounded-lg hover:bg-blue-100/70 transition-colors shadow-2xs"
          title="Instant 1-click presets for Omicron, Megger, Yokogawa, etc."
        >
          <Sparkles className="h-4 w-4 text-blue-600" />
          Built-in Presets
        </button>

        {/* Import profile button */}
        <button
          onClick={() => fileInputRef.current?.click()}
          className="flex items-center gap-2 px-3.5 py-2.5 bg-white border border-slate-200 text-slate-700 text-sm font-semibold rounded-lg hover:bg-slate-50 transition-colors shadow-2xs"
          title="Import machine profile JSON from network or thumb drive"
        >
          <Upload className="h-4 w-4 text-slate-500" />
          Import
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          className="hidden"
          onChange={handleFileImport}
        />

        {/* Search */}
        <div className="flex-1 min-w-48 relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search by profile name or machine model..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-200 rounded-lg bg-white placeholder-slate-400 text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#003a70]/20 focus:border-[#003a70]"
          />
        </div>

        {/* Filter */}
        <div className="flex items-center gap-2 bg-white px-3 py-1.5 border border-slate-200 rounded-lg">
          <SlidersHorizontal className="h-4 w-4 text-slate-400" />
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as TargetForm | 'all')}
            className="text-xs font-semibold bg-transparent text-slate-700 focus:outline-none cursor-pointer"
          >
            {FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Count */}
        <span className="text-xs font-semibold text-slate-500 bg-slate-100 px-3 py-2 rounded-lg border border-slate-200">
          {filtered.length} profile{filtered.length !== 1 ? 's' : ''}
        </span>
      </div>

      {/* Grid of profile cards */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs py-16 px-6 flex flex-col items-center justify-center text-center">
          <div className="w-16 h-16 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center mb-4 text-slate-400">
            <Database className="h-8 w-8 text-slate-400" />
          </div>
          {profiles.length === 0 ? (
            <>
              <h3 className="text-base font-bold text-slate-900">No Machine Profiles Configured</h3>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Create a custom profile or load one from our built-in machine library (Omicron, Megger, Yokogawa, etc.).
              </p>
              <div className="flex items-center gap-3 mt-5">
                <button
                  onClick={() => setPresetsModalOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#003a70] text-white text-xs font-semibold rounded-lg hover:bg-[#002a50] transition-colors shadow-xs"
                >
                  <Sparkles className="h-4 w-4 text-blue-300" />
                  Load Built-in Preset
                </button>
                <button
                  onClick={() => { setEditingProfile(null); setWizardOpen(true); }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 transition-colors shadow-xs"
                >
                  <Plus className="h-4 w-4" />
                  Custom Profile
                </button>
              </div>
            </>
          ) : (
            <>
              <h3 className="text-base font-bold text-slate-900">No Matching Profiles Found</h3>
              <p className="text-xs text-slate-500 mt-1">Try clearing your search query or selecting a different filter.</p>
              <button
                onClick={() => { setSearch(''); setFilter('all'); }}
                className="mt-4 px-3 py-1.5 text-xs font-semibold text-[#003a70] bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors"
              >
                Reset Filters
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((profile) => (
            <ProfileCard key={profile.id} profile={profile} onEdit={handleEdit} />
          ))}
        </div>
      )}

      {/* Built-in Presets Modal */}
      {presetsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-xs"
            onClick={() => setPresetsModalOpen(false)}
          />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/50">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-[#003a70] text-white">
                  <Sparkles className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Machine Presets Library</h3>
                  <p className="text-xs text-slate-500">Add pre-configured test profiles directly into your workspace.</p>
                </div>
              </div>
              <button
                onClick={() => setPresetsModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                &times;
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-3 divide-y divide-slate-100">
              {MACHINE_PRESETS.map((preset) => (
                <div key={preset.id} className="pt-3 first:pt-0 flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">{preset.presetName}</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-[#003a70] border border-blue-200">
                        {TARGET_FORM_LABELS[preset.targetForm]}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500">
                      Manufacturer: <span className="font-semibold text-slate-700">{preset.manufacturer}</span> &middot; Type: <span className="font-semibold uppercase text-slate-700">{preset.profile.connection.type}</span>
                    </div>
                    <p className="text-xs text-slate-600">{preset.description}</p>
                  </div>
                  <button
                    onClick={() => {
                      const now = new Date().toISOString();
                      const newProfile: MachineProfile = {
                        id: `profile-${Date.now()}`,
                        ...preset.profile,
                        isActive: true,
                        createdAt: now,
                        updatedAt: now,
                      };
                      addProfile(newProfile);
                      toast.success(`Added "${preset.presetName}" to profiles!`);
                      setPresetsModalOpen(false);
                    }}
                    className="shrink-0 px-3 py-1.5 text-xs font-bold text-white bg-[#003a70] hover:bg-[#002a50] rounded-lg transition-colors shadow-2xs"
                  >
                    Add & Activate
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Machine wizard modal */}
      {wizardOpen && (
        <MachineWizard
          editingProfile={editingProfile}
          onClose={handleWizardClose}
        />
      )}
    </div>
  );
};

export default ProfileList;
