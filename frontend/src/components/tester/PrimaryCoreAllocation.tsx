import {useRef, useState} from 'react';
import axios from '@/utils/axiosConfig';
import {toast} from 'sonner';
import {Button} from '../ui/button';
import {Check, ChevronDown} from 'lucide-react';
import {Popover, PopoverContent, PopoverTrigger} from '../ui/popover';
import {Command, CommandEmpty, CommandInput, CommandItem, CommandList} from '../ui/command';

export interface PrimaryAllocationData {
  summary: {primaryAvailable: boolean; readyUnitSets: number; available: Record<string, number>};
  units: Array<{uniqueId: string; currentStage: string; slots: Array<{coreNumber: number; coreType: string; accuracyClass: string; coreId: string}>}>;
  cores: Array<{coreId: string; coreType: string; accuracyClass: string; isAssigned: boolean; assignedUniqueId?: string}>;
}

function CorePicker({label, value, options, disabled, onChange}: {label: string; value: string; options: Array<{coreId: string; disabled: boolean}>; disabled: boolean; onChange: (value: string) => void}) {
  const [open, setOpen] = useState(false);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button variant="outline" role="combobox" aria-label={label} aria-expanded={open} disabled={disabled} className="w-full justify-between font-normal min-w-0">
        <span className="truncate min-w-0 text-left">{value || 'Select core'}</span><ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
      </Button>
    </PopoverTrigger>
    {open && <PopoverContent align="start" sideOffset={6} className="core-picker-popover">
      <Command>
        <CommandInput aria-label="Search approved cores" placeholder="Search core ID..." />
        <CommandList>
          <CommandEmpty>No matching approved cores.</CommandEmpty>
          {options.map(core => <CommandItem key={core.coreId} value={core.coreId} data-current={value === core.coreId} disabled={core.disabled} onSelect={() => {onChange(core.coreId); setOpen(false);}}>
            <span>{core.coreId}</span>{value === core.coreId && <Check aria-hidden="true" data-core-selected="true" />}
          </CommandItem>)}
        </CommandList>
      </Command>
    </PopoverContent>}
  </Popover>;
}

export function PrimaryCoreAllocation({data, onAssigned, searchQuery = ''}: {data: PrimaryAllocationData | null; onAssigned: () => void; searchQuery?: string}) {
  const [selected, setSelected] = useState<Record<string, Record<number, string>>>({});
  const [saving, setSaving] = useState('');
  const savingRef = useRef(false);
  const waiting = data?.units.filter(unit => unit.currentStage === 'secondary' || unit.slots.some(slot => !slot.coreId)) || [];
  if (!data || !waiting.length) return null;
  const visible = waiting.filter(unit => unit.uniqueId.toLowerCase().includes(searchQuery.trim().toLowerCase()));
  const eligible = (unit: typeof waiting[number], slot: typeof unit.slots[number]) => data.cores.filter(core => core.coreType === slot.coreType && (!core.isAssigned || core.assignedUniqueId === unit.uniqueId) && (!core.accuracyClass || !slot.accuracyClass || core.accuracyClass.toUpperCase().replace(/\s/g, '') === slot.accuracyClass.toUpperCase().replace(/\s/g, '')));
  const assign = async (unit: typeof waiting[number]) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(unit.uniqueId);
    try {
      await axios.put('/transformers/' + encodeURIComponent(unit.uniqueId) + '/assign-approved-cores', {selections: unit.slots.map(slot => ({coreNumber: slot.coreNumber, coreId: selected[unit.uniqueId]?.[slot.coreNumber] ?? slot.coreId}))});
      toast.success('Cores assigned. The transformer is ready for Primary Testing.');
      setSelected(current => { const next = {...current}; delete next[unit.uniqueId]; return next; });
      onAssigned();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Unable to assign cores. Refresh the list and retry.');
      onAssigned();
    } finally {
      savingRef.current = false;
      setSaving('');
    }
  };
  return <section className="primary-core-allocation space-y-2" aria-label="Assign approved Secondary cores">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="font-semibold">Assign cores <span className="text-sm font-normal text-gray-500">({visible.length} waiting)</span></h3>
      <p className="text-xs text-gray-500">Available: {Object.entries(data.summary.available).map(([type, count]) => `${type === 'ps' ? 'PS' : type}: ${count}`).join(' · ')}</p>
    </div>
    <div className="divide-y rounded-lg border bg-white overflow-hidden">
    {visible.map(unit => {
      const values = unit.slots.map(slot => selected[unit.uniqueId]?.[slot.coreNumber] ?? slot.coreId);
      const complete = values.every((value, index) => !!value && eligible(unit, unit.slots[index]).some(core => core.coreId === value)) && new Set(values).size === values.length;
      return <div key={unit.uniqueId} className="core-assignment-row" aria-label={'Assign cores to ' + unit.uniqueId}>
        <p className="text-sm font-medium break-all">{unit.uniqueId}</p>
        <div className="core-assignment-slots">
          {unit.slots.map(slot => <div key={slot.coreNumber} className="min-w-0 space-y-1">
            <p className="text-xs text-gray-500">{slot.coreNumber}. {slot.coreType === 'ps' ? 'PS' : slot.coreType === 'metering' ? 'Metering' : 'Protection'} {slot.accuracyClass}</p>
            <CorePicker label={unit.uniqueId + ' core ' + slot.coreNumber} value={selected[unit.uniqueId]?.[slot.coreNumber] ?? slot.coreId} disabled={!!saving} options={eligible(unit, slot).map(core => ({coreId: core.coreId, disabled: values.some((value, index) => unit.slots[index].coreNumber !== slot.coreNumber && value === core.coreId)}))} onChange={value => setSelected(current => ({...current, [unit.uniqueId]: {...current[unit.uniqueId], [slot.coreNumber]: value}}))} />
          </div>)}
        </div>
        <Button size="sm" aria-label="Assign approved cores" disabled={!complete || !!saving} onClick={() => void assign(unit)}>{saving === unit.uniqueId ? 'Assigning...' : 'Assign'}</Button>
      </div>;
    })}
    {!visible.length && <p className="p-4 text-sm text-gray-500">No waiting transformers match your search.</p>}
    </div>
  </section>;
}
