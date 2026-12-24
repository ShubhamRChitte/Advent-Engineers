import {useEffect, useId, useRef, useState} from 'react';
import {Check, ChevronDown, Loader2, Wrench, X} from 'lucide-react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {Dialog, DialogDescription, DialogTitle} from '../ui/dialog';
import {Popover, PopoverContent, PopoverTrigger} from '../ui/popover';
import {Command, CommandEmpty, CommandInput, CommandItem, CommandList} from '../ui/command';
import {CoreReplacementWarning} from './CoreReplacementWarning';
import './CoreReplacementDialog.css';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  coreType: string;
  oldCoreId: string;
  transformerId?: string | undefined;
  order: any;
  coreNumber: number | undefined;
  cores: any[];
  loading: boolean;
  busy: boolean;
  selectedCoreId: string;
  onSelect: (id: string) => void;
  onConfirm: () => void;
}

const idOf = (core: any): string => String(core.coreId || core.id || '');
const specsOf = (core: any): string => [
  core.specifications?.class && `Class ${core.specifications.class}`,
  core.specifications?.ratio,
  core.specifications?.turns && `${core.specifications.turns} turns`,
  core.specifications?.burden && `${String(core.specifications.burden).replace(/\s*VA$/i, '')} VA`,
].filter(Boolean).join(' · ');
const typeLabel = (type: string) => type.toLowerCase() === 'ps' ? 'PS' : type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();

export function CoreReplacementDialog({open, onOpenChange, coreType, oldCoreId, transformerId, order, coreNumber, cores, loading, busy, selectedCoreId, onSelect, onConfirm}: Props) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const fieldId = useId();
  const opener = useRef<HTMLElement | null>(null);
  const available = cores.filter(core => idOf(core) && String(core.coreType).toLowerCase() === coreType.toLowerCase());
  const selected = available.find(core => idOf(core) === selectedCoreId);
  useEffect(() => {
    setPickerOpen(false);
    setQuery('');
  }, [open, coreNumber]);
  return <Dialog open={open} onOpenChange={next => {if (!busy) onOpenChange(next);}}>
    <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="core-replacement-overlay no-print" />
    <DialogPrimitive.Content data-slot="dialog-content" className="core-replacement-dialog no-print" aria-label="Core replacement"
      onOpenAutoFocus={() => {opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;}}
      onCloseAutoFocus={event => {event.preventDefault(); opener.current?.focus();}}
      onEscapeKeyDown={event => {if (busy) event.preventDefault();}}
      onPointerDownOutside={event => event.preventDefault()}>
      <header className="core-replacement-header">
        <span className="core-replacement-icon"><Wrench aria-hidden="true" /></span>
        <div>
          <DialogTitle>Core replacement</DialogTitle>
          <DialogDescription>Choose a pre-tested core from Ready Stock.</DialogDescription>
        </div>
      </header>
      <div className="core-replacement-body">
        <dl className="core-replacement-summary">
          <div><dt>Core type</dt><dd>{typeLabel(coreType)}</dd></div>
          <div><dt>Current core</dt><dd>{oldCoreId || 'Not assigned'}</dd></div>
          {transformerId && <div><dt>Transformer</dt><dd>{transformerId}</dd></div>}
        </dl>
        <div className="core-replacement-field">
          <label htmlFor={fieldId}>Replacement core</label>
          <Popover open={pickerOpen} onOpenChange={next => {setPickerOpen(next); if (next) setQuery('');}}>
            <PopoverTrigger asChild>
              <button id={fieldId} type="button" role="combobox" aria-label="Select replacement core" aria-expanded={pickerOpen}
                disabled={loading || busy || !available.length} className="core-replacement-trigger">
                <span><strong>{selected ? idOf(selected) : loading ? 'Loading ready stock…' : 'Select a core'}</strong>
                  {selected && specsOf(selected) && <small>{specsOf(selected)}</small>}
                </span>
                {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
              </button>
            </PopoverTrigger>
            {pickerOpen && <PopoverContent align="start" sideOffset={6} collisionPadding={16} className="core-replacement-picker">
              <Command>
                <CommandInput aria-label="Search replacement cores" placeholder="Search core ID, class, ratio or turns…" value={query} onValueChange={setQuery} />
                <CommandList aria-label="Available replacement cores">
                  <CommandEmpty>No cores match your search.</CommandEmpty>
                  {available.map(core => <CommandItem key={idOf(core)} value={idOf(core)} keywords={[specsOf(core)]}
                    aria-label={idOf(core)} onSelect={() => {onSelect(idOf(core)); setPickerOpen(false);}}>
                    <span><strong>{idOf(core)}</strong><small>{specsOf(core) || typeLabel(core.coreType)}</small></span>
                    {idOf(core) === selectedCoreId && <Check data-replacement-selected="true" aria-hidden="true" />}
                  </CommandItem>)}
                </CommandList>
              </Command>
            </PopoverContent>}
          </Popover>
          <p className="core-replacement-help" role="status">{loading ? 'Loading available cores…' : available.length ? `${available.length} available ${typeLabel(coreType)} cores. Search by ID or specifications.` : `No available ${typeLabel(coreType)} cores in Ready Stock.`}</p>
        </div>
        <CoreReplacementWarning core={selected} order={order} coreNumber={coreNumber} coreType={coreType} oldCoreId={oldCoreId} />
      </div>
      <footer className="core-replacement-footer">
        <button type="button" className="core-replacement-cancel" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</button>
        <button type="button" className="core-replacement-confirm" disabled={busy || loading || !selected || !oldCoreId} onClick={onConfirm}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Wrench aria-hidden="true" />}{busy ? 'Replacing…' : 'Confirm Replace'}
        </button>
      </footer>
      <DialogPrimitive.Close aria-label="Close" disabled={busy}><X aria-hidden="true" /></DialogPrimitive.Close>
    </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </Dialog>;
}
