import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { MachineProfile, LiveReading, ConnectionStatus } from '../types';

interface ProfileStore {
  profiles: MachineProfile[];
  liveReadings: LiveReading[];
  connectionStatuses: Record<string, ConnectionStatus>;
  wsPort: number;
  autoDispatch: boolean;
  targetRowBehavior: 'active' | 'next-empty';
  startWithWindows: boolean;

  addProfile: (profile: MachineProfile) => void;
  updateProfile: (id: string, updates: Partial<MachineProfile>) => void;
  deleteProfile: (id: string) => void;
  setActiveProfile: (id: string, active: boolean) => void;
  addLiveReading: (reading: LiveReading) => void;
  clearLiveReadings: () => void;
  setConnectionStatus: (profileId: string, status: ConnectionStatus) => void;
  setWsPort: (port: number) => void;
  setAutoDispatch: (val: boolean) => void;
  setTargetRowBehavior: (val: 'active' | 'next-empty') => void;
  setStartWithWindows: (val: boolean) => void;
  duplicateProfile: (id: string) => void;
  importProfile: (profile: MachineProfile) => void;
}

export const useProfileStore = create<ProfileStore>()(
  persist(
    (set, get) => ({
      profiles: [],
      liveReadings: [],
      connectionStatuses: {},
      wsPort: 9876,
      autoDispatch: true,
      targetRowBehavior: 'active',
      startWithWindows: false,

      addProfile: (profile) =>
        set((state) => ({ profiles: [...state.profiles, profile] })),

      updateProfile: (id, updates) =>
        set((state) => ({
          profiles: state.profiles.map((p) =>
            p.id === id
              ? { ...p, ...updates, updatedAt: new Date().toISOString() }
              : p
          ),
        })),

      deleteProfile: (id) =>
        set((state) => ({
          profiles: state.profiles.filter((p) => p.id !== id),
        })),

      setActiveProfile: (id, active) =>
        set((state) => ({
          profiles: state.profiles.map((p) =>
            p.id === id ? { ...p, isActive: active } : p
          ),
        })),

      addLiveReading: (reading) =>
        set((state) => ({
          liveReadings: [reading, ...state.liveReadings.filter(item => item.id !== reading.id)].slice(0, 100),
        })),

      clearLiveReadings: () => set({ liveReadings: [] }),

      setConnectionStatus: (profileId, status) =>
        set((state) => ({
          connectionStatuses: {
            ...state.connectionStatuses,
            [profileId]: status,
          },
        })),

      setWsPort: (port) => set({ wsPort: port }),

      setAutoDispatch: (val) => set({ autoDispatch: val }),

      setTargetRowBehavior: (val) => set({ targetRowBehavior: val }),

      setStartWithWindows: (val) => set({ startWithWindows: val }),

      duplicateProfile: (id) => {
        const profile = get().profiles.find((p) => p.id === id);
        if (!profile) return;
        const now = new Date().toISOString();
        const duplicate: MachineProfile = {
          ...profile,
          id: `profile-${Date.now()}`,
          profileName: `${profile.profileName} (Copy)`,
          isActive: false,
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({ profiles: [...state.profiles, duplicate] }));
      },

      importProfile: (incoming) => {
        const existing = get().profiles.find((p) => p.id === incoming.id);
        const toAdd: MachineProfile = existing
          ? {
              ...incoming,
              id: `profile-${Date.now()}`,
              profileName: `${incoming.profileName} (Imported)`,
              isActive: false,
              updatedAt: new Date().toISOString(),
            }
          : { ...incoming, isActive: false };
        set((state) => ({ profiles: [...state.profiles, toAdd] }));
      },
    }),
    { name: 'advent-bridge-store' }
  )
);
