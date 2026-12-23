import { useState } from 'react';
import { Plus, Trash2, ChevronLeft, ChevronRight, Calendar, Hash, Type, Copy, Check, Layers, Minus, Briefcase, Zap, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import './IdPatternBuilder.css';

export interface PatternBlock {
  id: string;
  type: 'static' | 'year' | 'month' | 'day' | 'sequence' | 'counter' | 'separator' | 'jobRef' | 'orderRef' | 'coreType';
  value?: string | undefined;
  format?: string | undefined;
  padLength?: number | undefined;
  meteringCode?: string | undefined;
  psCode?: string | undefined;
  protectionCode?: string | undefined;
  selectedParts?: string[] | undefined;
  useOrderWiseSequence?: boolean | undefined;
}

interface IdPatternBuilderProps {
  categoryKey: string;
  label: string;
  desc: string;
  config: {
    enabled: boolean;
    prefix: string;
    lastSequence: number;
    lastSequencePT?: number;
    padLength: number;
    patternBlocks?: PatternBlock[];
  };
  orderIdBlocks?: PatternBlock[];
  onChange: (key: string, updatedConfig: any) => void;
}

export function IdPatternBuilder({ categoryKey, label, desc, config, orderIdBlocks, onChange }: IdPatternBuilderProps) {
  const [copied, setCopied] = useState(false);
  const [dropdownOpenForBlock, setDropdownOpenForBlock] = useState<string | null>(null);

  // Default fallback blocks if empty
  const blocks: PatternBlock[] = config.patternBlocks && config.patternBlocks.length > 0 
    ? config.patternBlocks 
    : (categoryKey === 'preTestCoreId' 
      ? [
          { id: 'b-coreType', type: 'coreType', meteringCode: 'M', psCode: 'PS', protectionCode: 'P' },
          { id: 'b-year', type: 'year', format: 'YYYY' },
          { id: 'b-sep', type: 'separator', value: '-' },
          { id: 'b-seq', type: 'sequence', padLength: config.padLength || 3 }
        ]
      : [
          { id: 'b-prefix', type: 'static', value: config.prefix || 'PREFIX-' },
          { id: 'b-year', type: 'year', format: 'YYYY' },
          { id: 'b-sep', type: 'separator', value: '-' },
          { id: 'b-seq', type: 'sequence', padLength: config.padLength || 3 }
        ]);

  const updateConfig = (
    newBlocks: PatternBlock[], 
    newSeqVal?: number, 
    seqField: 'lastSequence' | 'lastSequencePT' = 'lastSequence', 
    newEnabled?: boolean
  ) => {
    const prefixStr = evaluatePreview(newBlocks, 0, false);
    const seqBlock = newBlocks.find(b => b.type === 'sequence');
    const padLen = seqBlock?.padLength || config.padLength || 3;

    onChange(categoryKey, {
      ...config,
      enabled: newEnabled !== undefined ? newEnabled : config.enabled,
      [seqField]: newSeqVal !== undefined ? newSeqVal : (config[seqField] !== undefined ? config[seqField] : 0),
      prefix: config.prefix || prefixStr,
      padLength: padLen,
      patternBlocks: newBlocks
    });
  };

  const handleSequenceChange = (val: number, field: 'lastSequence' | 'lastSequencePT' = 'lastSequence') => {
    updateConfig(blocks, val, field);
  };

  const addBlock = (type: PatternBlock['type'], defaultVal?: string, defaultFmt?: string) => {
    const newBlock: PatternBlock = {
      id: `block-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      type,
      value: defaultVal || (type === 'static' ? 'PREFIX-' : type === 'separator' ? '-' : ''),
      format: defaultFmt || (type === 'year' ? 'YYYY' : type === 'month' ? 'MM' : undefined),
      padLength: type === 'sequence' ? 3 : undefined
    };
    updateConfig([...blocks, newBlock]);
    toast.success(`Added ${type} to ID pattern`);
  };

  const removeBlock = (id: string) => {
    if (blocks.length <= 1) {
      toast.error("ID pattern must contain at least one part");
      return;
    }
    updateConfig(blocks.filter(b => b.id !== id));
  };

  const moveBlock = (index: number, direction: 'left' | 'right') => {
    const newIndex = direction === 'left' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= blocks.length) return;
    const newBlocks = [...blocks];
    const [moved] = newBlocks.splice(index, 1);
    if (moved) {
      newBlocks.splice(newIndex, 0, moved);
      updateConfig(newBlocks);
    }
  };

  const updateBlockProp = (id: string, field: keyof PatternBlock, value: any) => {
    const newBlocks = blocks.map(b => {
      if (b.id === id) {
        return { ...b, [field]: value };
      }
      return b;
    });
    updateConfig(newBlocks);
  };

  const getOrderIdParts = (): { id: string; label: string; sampleVal: string }[] => {
    const targetBlocks = orderIdBlocks && orderIdBlocks.length > 0
      ? orderIdBlocks
      : [
          { id: 'b-prefix', type: 'static', value: 'ORD-' },
          { id: 'b-year', type: 'year', format: 'YYYY' },
          { id: 'b-sep', type: 'separator', value: '-' },
          { id: 'b-seq', type: 'sequence', padLength: 3 }
        ];

    const now = new Date();
    const YYYY = now.getFullYear().toString();
    const YY = YYYY.slice(-2);
    const MM = String(now.getMonth() + 1).padStart(2, '0');
    const monthShortNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const Mon = monthShortNames[now.getMonth()];
    const Full = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][now.getMonth()];
    const DD = String(now.getDate()).padStart(2, '0');

    return targetBlocks.map((b, i) => {
      let sampleVal = '';
      let labelText = '';
      switch (b.type) {
        case 'static':
          sampleVal = b.value || 'ORD-';
          labelText = `Text (${sampleVal})`;
          break;
        case 'separator':
          sampleVal = b.value || '-';
          labelText = `Separator (${sampleVal})`;
          break;
        case 'year':
          sampleVal = b.format === 'YY' ? YY : YYYY;
          labelText = `Year (${sampleVal})`;
          break;
        case 'month':
          sampleVal = b.format === 'Mon' ? (Mon || '') : b.format === 'Full' ? (Full || '') : MM;
          labelText = `Month (${sampleVal})`;
          break;
        case 'day':
          sampleVal = DD;
          labelText = `Day (${sampleVal})`;
          break;
        case 'sequence':
          sampleVal = String(8).padStart(b.padLength || 3, '0');
          labelText = `Seq (${sampleVal})`;
          break;
        default:
          sampleVal = b.value || '';
          labelText = `Node #${i + 1} (${sampleVal})`;
      }
      return {
        id: b.id || `part-${i}`,
        label: `${i + 1}. ${labelText}`,
        sampleVal
      };
    });
  };

  const hasOrderWiseSequence = blocks.some(b => (b.type === 'orderRef' || b.type === 'jobRef') && b.useOrderWiseSequence === true);

  const evaluatePreview = (targetBlocks: PatternBlock[], nextSeqOffset: number = 1, includeSeqNumber: boolean = true) => {
    const now = new Date();
    const YYYY = now.getFullYear().toString();
    const YY = YYYY.slice(-2);
    const MM = String(now.getMonth() + 1).padStart(2, '0');
    const monthShortNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const Mon = monthShortNames[now.getMonth()];
    const Full = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][now.getMonth()];
    const DD = String(now.getDate()).padStart(2, '0');

    const isOrderWise = targetBlocks.some(b => (b.type === 'orderRef' || b.type === 'jobRef') && b.useOrderWiseSequence === true);
    const baseSeq = isOrderWise ? 0 : Number(config.lastSequence || 0);
    const nextSeq = baseSeq + nextSeqOffset;

    let result = '';
    for (const b of targetBlocks) {
      switch (b.type) {
        case 'static':
          result += b.value || '';
          break;
        case 'separator':
          result += b.value || '-';
          break;
        case 'year':
          result += b.format === 'YY' ? YY : YYYY;
          break;
        case 'month':
          result += b.format === 'Mon' ? (Mon || '') : b.format === 'Full' ? (Full || '') : MM;
          break;
        case 'day':
          result += DD;
          break;
        case 'sequence':
          if (includeSeqNumber) {
            result += String(nextSeq).padStart(b.padLength || 3, '0');
          }
          break;
        case 'orderRef':
        case 'jobRef':
          const orderParts = getOrderIdParts();
          const selected = b.selectedParts || orderParts.map(p => p.id);
          const orderRefVal = orderParts
            .filter(p => selected.includes(p.id))
            .map(p => p.sampleVal)
            .join('');
          result += orderRefVal || 'ORD-2026-008';
          break;
        case 'coreType':
          result += b.meteringCode !== undefined ? b.meteringCode : (b.value || 'M');
          break;
        default:
          result += b.value || '';
      }
    }

    // Auto-append sequence fallback if no sequence block is in pattern blocks (matches backend buildIdFromBlocks)
    const hasSeqBlock = targetBlocks.some(b => b && (b.type === 'sequence' || (b.type as string) === 'counter'));
    if (!hasSeqBlock && includeSeqNumber) {
      const pad = config.padLength || 3;
      const separator = result.endsWith('-') ? '' : '-';
      result += `${separator}${String(nextSeq).padStart(pad, '0')}`;
    }

    return result;
  };

  const previewNextId = evaluatePreview(blocks, 1, true);

  const copyPreviewToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(previewNextId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Unable to copy the sample ID');
    }
  };

  const partTypes = [
    { type: 'static', label: 'Text', Icon: Type },
    { type: 'year', label: 'Year', Icon: Calendar },
    { type: 'month', label: 'Month', Icon: Calendar },
    { type: 'day', label: 'Day', Icon: Calendar },
    { type: 'sequence', label: 'Counter', Icon: Hash },
    { type: 'separator', label: 'Separator', Icon: Minus },
    ...(categoryKey === 'transformerId' ? [{ type: 'orderRef', label: 'Order reference', Icon: Briefcase }] : []),
    ...(['preTestCoreId', 'preTestBatchId'].includes(categoryKey) ? [{ type: 'coreType', label: 'Core code', Icon: Zap }] : [])
  ] as { type: PatternBlock['type']; label: string; Icon: typeof Type }[];

  const getPartLabel = (type: PatternBlock['type']) =>
    partTypes.find(part => part.type === type)?.label || (type === 'jobRef' ? 'Order reference' : type === 'counter' ? 'Counter' : type);

  return (
    <section className="id-pattern-builder" aria-label={label + ' pattern editor'}>
      <div className="id-builder-heading">
        <span className="id-builder-icon"><Layers aria-hidden="true" /></span>
        <div><h3>{label}</h3><p>{desc}</p></div>
      </div>

      <div className="id-preview">
        <div className="id-preview-value">
          <span className="id-field-label">Sample next ID</span>
          <output aria-label="Sample next ID">{previewNextId}</output>
          <p>Preview only. An ID is generated when a record is created.</p>
          {hasOrderWiseSequence && <span className="id-sequence-note">Counter restarts at 001 for each order.</span>}
        </div>
        <button type="button" onClick={copyPreviewToClipboard} className="id-secondary-button">
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy sample'}
        </button>
      </div>

      <div className="id-builder-section id-counter-section">
        <div><h4>Sequence counters</h4><p>Last issued number. The next ID uses this number + 1.</p></div>
        <div className="id-counter-fields">
          <label className="id-field">
            <span>{['orderId', 'transformerId'].includes(categoryKey) ? 'CT counter' : 'Last issued number'}</span>
            <input type="number" min="0" step="1" value={config.lastSequence ?? 0}
              onChange={e => handleSequenceChange(parseInt(e.target.value) || 0, 'lastSequence')} />
          </label>
          {['orderId', 'transformerId'].includes(categoryKey) && (
            <label className="id-field">
              <span>PT counter</span>
              <input type="number" min="0" step="1" value={config.lastSequencePT ?? 0}
                onChange={e => handleSequenceChange(parseInt(e.target.value) || 0, 'lastSequencePT')} />
            </label>
          )}
        </div>
      </div>

      <div className="id-builder-section">
        <div className="id-pattern-heading">
          <div><h4>ID pattern</h4><p>Parts are joined in order. Use the arrows to rearrange them.</p></div>
          <span className="id-part-count">{blocks.length} parts</span>
        </div>
        <ol className="id-pattern-parts">
          {blocks.map((block, idx) => {
            const PartIcon = partTypes.find(part => part.type === block.type)?.Icon || Hash;
            return (
              <li key={block.id} className="id-pattern-part" aria-label={'Part ' + (idx + 1) + ': ' + getPartLabel(block.type)}>
                <div className="id-part-heading">
                  <span className="id-step">{idx + 1}</span>
                  <PartIcon aria-hidden="true" />
                  <h5>{getPartLabel(block.type)}</h5>
                  <div className="id-part-actions">
                    <button type="button" disabled={idx === 0} onClick={() => moveBlock(idx, 'left')} title="Move earlier" aria-label={'Move part ' + (idx + 1) + ' earlier'}><ChevronLeft /></button>
                    <button type="button" disabled={idx === blocks.length - 1} onClick={() => moveBlock(idx, 'right')} title="Move later" aria-label={'Move part ' + (idx + 1) + ' later'}><ChevronRight /></button>
                    <button type="button" className="id-remove-part" onClick={() => removeBlock(block.id)} title="Remove part" aria-label={'Remove part ' + (idx + 1)}><Trash2 /></button>
                  </div>
                </div>
                <div className="id-part-fields">
                  {block.type === 'static' && (
                    <label className="id-field"><span>Text / prefix</span>
                      <input value={block.value || ''} placeholder="e.g. TR-" onChange={e => updateBlockProp(block.id, 'value', e.target.value)} />
                    </label>
                  )}
                  {block.type === 'separator' && (
                    <label className="id-field"><span>Character</span>
                      <select value={block.value || '-'} onChange={e => updateBlockProp(block.id, 'value', e.target.value)}>
                        <option value="-">Dash ( - )</option><option value="/">Slash ( / )</option><option value="_">Underscore ( _ )</option><option value=".">Dot ( . )</option>
                      </select>
                    </label>
                  )}
                  {block.type === 'year' && (
                    <label className="id-field"><span>Year format</span>
                      <select value={block.format || 'YYYY'} onChange={e => updateBlockProp(block.id, 'format', e.target.value)}>
                        <option value="YYYY">4 digits (2026)</option><option value="YY">2 digits (26)</option>
                      </select>
                    </label>
                  )}
                  {block.type === 'month' && (
                    <label className="id-field"><span>Month format</span>
                      <select value={block.format || 'MM'} onChange={e => updateBlockProp(block.id, 'format', e.target.value)}>
                        <option value="MM">Numeric (07)</option><option value="Mon">Short name (JUL)</option><option value="Full">Full name (July)</option>
                      </select>
                    </label>
                  )}
                  {block.type === 'day' && <p className="id-day-note">Two-digit day of the month (01-31).</p>}
                  {(block.type === 'sequence' || block.type === 'counter') && (
                    <label className="id-field"><span>Minimum digits</span>
                      <select value={block.padLength || 3} onChange={e => updateBlockProp(block.id, 'padLength', parseInt(e.target.value) || 1)}>
                        <option value={2}>2 digits (01)</option><option value={3}>3 digits (001)</option><option value={4}>4 digits (0001)</option><option value={5}>5 digits (00001)</option>
                      </select>
                    </label>
                  )}
                  {(block.type === 'orderRef' || block.type === 'jobRef') && (
                    <div className="id-order-reference">
                      <button type="button" className="id-secondary-button" aria-expanded={dropdownOpenForBlock === block.id}
                        onClick={() => setDropdownOpenForBlock(dropdownOpenForBlock === block.id ? null : block.id)}>
                        Order ID parts <ChevronDown aria-hidden="true" />
                      </button>
                      {dropdownOpenForBlock === block.id && (
                        <fieldset className="id-order-parts"><legend>Include these parts</legend>
                          {getOrderIdParts().map(part => {
                            const selected = block.selectedParts || getOrderIdParts().map(p => p.id);
                            return <label key={part.id} className="id-checkbox-field">
                              <input type="checkbox" checked={selected.includes(part.id)} onChange={e =>
                                updateBlockProp(block.id, 'selectedParts', e.target.checked ? [...selected, part.id] : selected.filter(id => id !== part.id))} />
                              <span>{part.label}</span>
                            </label>;
                          })}
                        </fieldset>
                      )}
                      <label className="id-checkbox-field">
                        <input type="checkbox" checked={block.useOrderWiseSequence === true}
                          onChange={e => updateBlockProp(block.id, 'useOrderWiseSequence', e.target.checked)} />
                        <span>Restart counter for each order</span>
                      </label>
                    </div>
                  )}
                  {block.type === 'coreType' && (
                    <div className="id-core-codes">
                      {([
                        ['meteringCode', 'Metering', block.meteringCode ?? block.value ?? 'M'],
                        ['psCode', 'PS', block.psCode ?? 'PS'],
                        ['protectionCode', 'Protection', block.protectionCode ?? 'P']
                      ] as const).map(([field, title, value]) =>
                        <label key={field} className="id-field"><span>{title}</span>
                          <input value={value} onChange={e => updateBlockProp(block.id, field, e.target.value)} />
                        </label>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="id-add-parts" role="group" aria-label="Add pattern part">
          <span><Plus aria-hidden="true" /> Add part</span>
          {partTypes.map(({ type, label: partLabel, Icon }) => (
            <button key={type} type="button" className="id-secondary-button"
              onClick={() => addBlock(type)}><Icon aria-hidden="true" />{partLabel}</button>
          ))}
        </div>
      </div>
    </section>
  );
}
