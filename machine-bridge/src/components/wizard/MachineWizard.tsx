import React, { useState, useReducer } from 'react';
import { X, ChevronRight } from 'lucide-react';
import { MachineProfile, ConnectionType, TargetForm, FieldMapping } from '../../types';
import { MachinePreset } from '../../data/machinePresets';
import { useProfileStore } from '../../store/useProfileStore';
import { toast } from 'sonner';
import Step1Connection from './Step1Connection';
import Step2Capture from './Step2Capture';
import Step3Mapper from './Step3Mapper';
import Step4Verify from './Step4Verify';

export interface WizardState {
  connectionType: ConnectionType;
  targetForm: TargetForm;
  connectionConfig: MachineProfile['connection'];
  capturedSample: string;
  mappings: FieldMapping[];
  profileName: string;
  machineType: string;
}

type WizardAction =
  | { type: 'SET_CONNECTION_TYPE'; payload: ConnectionType }
  | { type: 'SET_TARGET_FORM'; payload: TargetForm }
  | { type: 'SET_CONNECTION_CONFIG'; payload: Partial<MachineProfile['connection']> }
  | { type: 'SET_CAPTURED_SAMPLE'; payload: string }
  | { type: 'SET_MAPPINGS'; payload: FieldMapping[] }
  | { type: 'ADD_MAPPING'; payload: FieldMapping }
  | { type: 'REMOVE_MAPPING'; payload: string }
  | { type: 'UPDATE_MAPPING'; payload: { id: string; updates: Partial<FieldMapping> } }
  | { type: 'SET_PROFILE_NAME'; payload: string }
  | { type: 'SET_MACHINE_TYPE'; payload: string }
  | { type: 'LOAD_PRESET'; payload: MachinePreset };

function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'LOAD_PRESET':
      return {
        ...state,
        connectionType: action.payload.profile.connection.type,
        targetForm: action.payload.profile.targetForm,
        connectionConfig: { ...action.payload.profile.connection },
        capturedSample: action.payload.profile.capturedSample ?? '',
        mappings: [...action.payload.profile.mappings],
        profileName: action.payload.profile.profileName,
        machineType: action.payload.profile.machineType,
      };
    case 'SET_CONNECTION_TYPE':
      return {
        ...state,
        connectionType: action.payload,
        connectionConfig: { ...state.connectionConfig, type: action.payload },
      };
    case 'SET_TARGET_FORM':
      return { ...state, targetForm: action.payload };
    case 'SET_CONNECTION_CONFIG':
      return {
        ...state,
        connectionConfig: { ...state.connectionConfig, ...action.payload },
      };
    case 'SET_CAPTURED_SAMPLE':
      return { ...state, capturedSample: action.payload };
    case 'SET_MAPPINGS':
      return { ...state, mappings: action.payload };
    case 'ADD_MAPPING':
      return { ...state, mappings: [...state.mappings, action.payload] };
    case 'REMOVE_MAPPING':
      return { ...state, mappings: state.mappings.filter((m) => m.id !== action.payload) };
    case 'UPDATE_MAPPING':
      return {
        ...state,
        mappings: state.mappings.map((m) =>
          m.id === action.payload.id ? { ...m, ...action.payload.updates } : m
        ),
      };
    case 'SET_PROFILE_NAME':
      return { ...state, profileName: action.payload };
    case 'SET_MACHINE_TYPE':
      return { ...state, machineType: action.payload };
    default:
      return state;
  }
}

const DEFAULT_STATE: WizardState = {
  connectionType: 'serial',
  targetForm: 'CORE_TESTING',
  connectionConfig: { type: 'serial', baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none' },
  capturedSample: '',
  mappings: [],
  profileName: '',
  machineType: '',
};

const STEPS = [
  { number: 1, label: 'Connection' },
  { number: 2, label: 'Capture' },
  { number: 3, label: 'Map Fields' },
  { number: 4, label: 'Verify & Save' },
];

interface MachineWizardProps {
  editingProfile: MachineProfile | null;
  onClose: () => void;
}

const MachineWizard: React.FC<MachineWizardProps> = ({ editingProfile, onClose }) => {
  const { addProfile, updateProfile } = useProfileStore();
  const [currentStep, setCurrentStep] = useState(1);

  const initialState: WizardState = editingProfile
    ? {
        connectionType: editingProfile.connection.type,
        targetForm: editingProfile.targetForm,
        connectionConfig: editingProfile.connection,
        capturedSample: editingProfile.capturedSample ?? '',
        mappings: editingProfile.mappings,
        profileName: editingProfile.profileName,
        machineType: editingProfile.machineType,
      }
    : DEFAULT_STATE;

  const [state, dispatch] = useReducer(wizardReducer, initialState);

  const canProceed = () => {
    if (currentStep === 1) return state.connectionType !== undefined;
    if (currentStep === 2) return true; // sample optional
    if (currentStep === 3) return true; // mappings optional
    if (currentStep === 4) return state.profileName.trim().length > 0;
    return true;
  };

  const handleNext = () => {
    if (currentStep < 4) setCurrentStep((s) => s + 1);
  };

  const handleBack = () => {
    if (currentStep > 1) setCurrentStep((s) => s - 1);
  };

  const handleSave = () => {
    const now = new Date().toISOString();
    if (editingProfile) {
      updateProfile(editingProfile.id, {
        profileName: state.profileName,
        machineType: state.machineType,
        targetForm: state.targetForm,
        connection: state.connectionConfig,
        mappings: state.mappings,
        capturedSample: state.capturedSample,
        updatedAt: now,
      });
      toast.success('Profile updated successfully');
    } else {
      const profile: MachineProfile = {
        id: `profile-${Date.now()}`,
        profileName: state.profileName,
        machineType: state.machineType,
        targetForm: state.targetForm,
        connection: state.connectionConfig,
        mappings: state.mappings,
        capturedSample: state.capturedSample,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      };
      addProfile(profile);
      toast.success('Profile created successfully');
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Overlay */}
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal */}
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col mx-4">
        {/* Modal header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-gray-200 flex-shrink-0">
          <div>
            <h2 className="text-base font-semibold text-[#1a1a1a]">
              {editingProfile ? 'Edit Machine Profile' : 'New Machine Profile'}
            </h2>
            <p className="text-xs text-[#64748b] mt-0.5">
              Configure how to capture and map machine output
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <X className="h-4 w-4 text-[#64748b]" />
          </button>
        </div>

        {/* Step progress */}
        <div className="px-6 py-4 border-b border-gray-100 flex-shrink-0">
          <div className="flex items-center gap-0">
            {STEPS.map((step, idx) => {
              const isActive = step.number === currentStep;
              const isDone = step.number < currentStep;
              return (
                <React.Fragment key={step.number}>
                  <div className="flex items-center gap-2">
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold transition-all ${
                        isActive
                          ? 'bg-[#003a70] text-white'
                          : isDone
                          ? 'bg-green-500 text-white'
                          : 'bg-gray-100 text-[#64748b]'
                      }`}
                    >
                      {isDone ? '✓' : step.number}
                    </div>
                    <span
                      className={`text-xs font-medium ${
                        isActive ? 'text-[#003a70]' : isDone ? 'text-green-600' : 'text-[#64748b]'
                      }`}
                    >
                      {step.label}
                    </span>
                  </div>
                  {idx < STEPS.length - 1 && (
                    <ChevronRight className="h-4 w-4 text-gray-300 mx-2 flex-shrink-0" />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Step content */}
        <div className="flex-1 overflow-y-auto">
          {currentStep === 1 && (
            <Step1Connection state={state} dispatch={dispatch} />
          )}
          {currentStep === 2 && (
            <Step2Capture state={state} dispatch={dispatch} />
          )}
          {currentStep === 3 && (
            <Step3Mapper state={state} dispatch={dispatch} />
          )}
          {currentStep === 4 && (
            <Step4Verify state={state} dispatch={dispatch} onSave={handleSave} />
          )}
        </div>

        {/* Footer nav */}
        <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-between flex-shrink-0">
          <button
            onClick={handleBack}
            disabled={currentStep === 1}
            className="px-4 py-2 text-sm font-medium text-[#64748b] border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            Back
          </button>

          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-[#64748b] hover:text-[#1a1a1a] transition-colors"
            >
              Cancel
            </button>

            {currentStep < 4 ? (
              <button
                onClick={handleNext}
                disabled={!canProceed()}
                className="px-5 py-2 bg-[#003a70] text-white text-sm font-medium rounded-lg hover:bg-[#003a70]/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Continue
              </button>
            ) : (
              <button
                onClick={handleSave}
                disabled={!state.profileName.trim()}
                className="px-5 py-2 bg-[#003a70] text-white text-sm font-medium rounded-lg hover:bg-[#003a70]/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Save Profile
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default MachineWizard;
