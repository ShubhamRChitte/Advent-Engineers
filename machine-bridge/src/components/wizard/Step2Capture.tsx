import React, { useState, useRef, useEffect } from 'react';
import { Play, Square, ClipboardPaste, CheckCircle2, AlertTriangle, Terminal } from 'lucide-react';
import { WizardState } from './MachineWizard';
import { cn } from '../../lib/utils';
import { toast } from 'sonner';

interface Step2Props {
  state: WizardState;
  dispatch: React.Dispatch<any>;
}

function formatTs() {
  return new Date().toLocaleTimeString('en-GB', { hour12: false });
}

const Step2Capture: React.FC<Step2Props> = ({ state, dispatch }) => {
  const [isListening, setIsListening] = useState(false);
  const [lines, setLines] = useState<{ ts: string; text: string }[]>([]);
  const [frozen, setFrozen] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteValue, setPasteValue] = useState('');
  const termRef = useRef<HTMLDivElement>(null);

  // Scroll terminal to bottom
  useEffect(() => {
    if (termRef.current && !frozen) {
      termRef.current.scrollTop = termRef.current.scrollHeight;
    }
  }, [lines, frozen]);

  const startListening = async () => {
    const ipc = (window as any).electronAPI;
    if (!ipc) { toast.error('Open the desktop bridge to capture hardware, or paste a real export.'); return; }
    setFrozen(false);
    setLines([]);
    try {
      const result = await ipc.invoke('ipc:capture-start', { ...state.connectionConfig, type: state.connectionType });
      if (!result.success) { toast.error(result.error || 'Could not start capture'); return; }
      setIsListening(true);
    } catch (error) { toast.error(String(error)); }
  };

  const stopListening = () => {
    setIsListening(false);
    (window as any).electronAPI?.invoke('ipc:capture-stop');
  };

  const handleUseSample = () => {
    const sample = lines.map((l) => l.text).join('\n');
    dispatch({ type: 'SET_CAPTURED_SAMPLE', payload: sample });
    stopListening();
    setFrozen(true);
    toast.success('Sample captured — proceed to Map Fields');
  };

  const handleUsePaste = () => {
    if (!pasteValue.trim()) {
      toast.error('Please paste some machine output first');
      return;
    }
    dispatch({ type: 'SET_CAPTURED_SAMPLE', payload: pasteValue.trim() });
    toast.success('Sample loaded from paste — proceed to Map Fields');
  };

  useEffect(() => {
    const ipc = (window as any).electronAPI;
    const data = ipc?.on('hardware:data', (_: unknown, reading: any) => {
      if (reading.profileId === '__capture__') setLines(previous => [...previous.slice(-199), { ts: formatTs(), text: reading.rawData }]);
    });
    const status = ipc?.on('hardware:status', (_: unknown, reading: any) => {
      if (reading.profileId === '__capture__' && reading.error) toast.error(reading.error, { id: 'capture' });
    });
    return () => { data?.(); status?.(); ipc?.invoke('ipc:capture-stop'); };
  }, []);

  const hasCurrent = state.capturedSample.length > 0;

  return (
    <div className="p-6 space-y-4">
      {/* Existing sample notice */}
      {hasCurrent && !isListening && lines.length === 0 && (
        <div className="flex items-center gap-2 px-4 py-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
          <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
          <span>
            A captured sample is already saved for this profile. You can keep it or recapture below.
          </span>
        </div>
      )}

      <div className="grid grid-cols-5 gap-4 min-h-[320px]">
        {/* Terminal panel (60%) */}
        <div className="col-span-3 flex flex-col rounded-xl overflow-hidden border border-gray-800 bg-gray-900">
          <div className="flex items-center gap-2 px-3 py-2 bg-gray-800 border-b border-gray-700">
            <Terminal className="h-3.5 w-3.5 text-green-400" />
            <span className="text-xs font-mono text-green-400 flex-1">Machine Output</span>
            {isListening && (
              <span className="flex items-center gap-1 text-[11px] text-green-400">
                <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" />
                LIVE
              </span>
            )}
            {frozen && (
              <span className="text-[11px] text-yellow-400 font-mono">FROZEN</span>
            )}
          </div>
          <div
            ref={termRef}
            className="flex-1 overflow-y-auto p-3 font-mono text-sm text-green-400 leading-relaxed"
          >
            {lines.length === 0 && !hasCurrent ? (
              <span className="text-green-700 text-xs">
                -- Waiting for connection. Click "Start Listening" to begin. --
              </span>
            ) : lines.length === 0 && hasCurrent ? (
              <pre className="text-green-400 text-xs whitespace-pre-wrap">{state.capturedSample}</pre>
            ) : (
              lines.map((line, i) => (
                <div key={i} className="flex gap-2">
                  <span className="text-green-700 select-none flex-shrink-0">[{line.ts}]</span>
                  <span>{line.text}</span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right panel (40%) */}
        <div className="col-span-2 flex flex-col gap-3">
          {/* Instructions card */}
          <div className="flex-1 border border-gray-200 rounded-xl p-4 bg-[#f5f7fa]/50">
            <h3 className="text-sm font-semibold text-[#1a1a1a] mb-2">Instructions</h3>
            <ol className="text-xs text-[#64748b] space-y-2 list-decimal list-inside leading-relaxed">
              <li>Click <strong>Start Listening</strong> to open the connection.</li>
              <li>Trigger a test on the physical machine to generate output.</li>
              <li>Watch the terminal fill with data.</li>
              <li>Click <strong>Use This Sample</strong> to freeze and capture the output.</li>
            </ol>
            {state.connectionType === 'manual' && (
              <div className="mt-3 flex items-start gap-2 text-xs text-orange-700 bg-orange-50 border border-orange-200 rounded-lg p-2.5">
                <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" />
                Manual mode — use Paste Mode to supply a sample.
              </div>
            )}
          </div>

          {/* Control buttons */}
          <div className="flex flex-col gap-2">
            {!isListening ? (
              <button
                onClick={startListening}
                className="flex items-center justify-center gap-2 py-2.5 px-4 bg-[#003a70] text-white text-sm font-medium rounded-lg hover:bg-[#003a70]/90 transition-colors"
              >
                <Play className="h-4 w-4" />
                Start Listening
              </button>
            ) : (
              <button
                onClick={stopListening}
                className="flex items-center justify-center gap-2 py-2.5 px-4 bg-red-600 text-white text-sm font-medium rounded-lg hover:bg-red-700 transition-colors"
              >
                <Square className="h-4 w-4" />
                Stop
              </button>
            )}

            {lines.length > 0 && !frozen && (
              <button
                onClick={handleUseSample}
                className="flex items-center justify-center gap-2 py-2.5 px-4 bg-green-600 text-white text-sm font-medium rounded-lg hover:bg-green-700 transition-colors"
              >
                <CheckCircle2 className="h-4 w-4" />
                Use This Sample
              </button>
            )}

            <button
              onClick={() => setPasteMode((v) => !v)}
              className={cn(
                'flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium rounded-lg border transition-colors',
                pasteMode
                  ? 'bg-[#003a70]/5 text-[#003a70] border-[#003a70]/30'
                  : 'bg-white text-[#64748b] border-gray-200 hover:bg-gray-50'
              )}
            >
              <ClipboardPaste className="h-4 w-4" />
              Paste Mode
            </button>
          </div>
        </div>
      </div>

      {/* Paste mode panel */}
      {pasteMode && (
        <div className="border border-gray-200 rounded-xl p-4 bg-white space-y-3">
          <div>
            <h4 className="text-sm font-semibold text-[#1a1a1a] mb-1">Paste Machine Output</h4>
            <p className="text-xs text-[#64748b]">
              Paste a raw output sample from the machine (useful for pre-configuration before hardware arrives).
            </p>
          </div>
          <textarea
            className="w-full h-36 p-3 font-mono text-xs border border-gray-200 rounded-lg bg-[#f5f7fa] placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#003a70]/20 focus:border-[#003a70]/50 resize-none"
            placeholder={'RATIO_ERR: -0.023\nPHASE_ERR: 1.42\nSEC_RES: 0.187\n...'}
            value={pasteValue}
            onChange={(e) => setPasteValue(e.target.value)}
          />
          <button
            onClick={handleUsePaste}
            disabled={!pasteValue.trim()}
            className="flex items-center gap-2 px-4 py-2 bg-[#003a70] text-white text-sm font-medium rounded-lg hover:bg-[#003a70]/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <CheckCircle2 className="h-4 w-4" />
            Load as Sample
          </button>
        </div>
      )}

      {/* Captured sample summary */}
      {state.capturedSample && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-green-50 border border-green-200 rounded-lg text-xs text-green-700 font-medium">
          <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
          Sample captured ({state.capturedSample.split('\n').length} lines) — ready for field mapping
        </div>
      )}
    </div>
  );
};

export default Step2Capture;
