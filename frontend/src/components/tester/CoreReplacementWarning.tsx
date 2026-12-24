import {AlertTriangle} from 'lucide-react';
import {coreReplacementCompatibility} from '../../utils/coreReplacementCompatibility';

export function CoreReplacementWarning({core, order, coreNumber, coreType, oldCoreId}: {core: any; order: any; coreNumber: number | undefined; coreType: string; oldCoreId?: string | undefined}) {
  const {mismatches, unverified} = coreReplacementCompatibility(core, order, coreNumber, coreType, oldCoreId);
  if (!mismatches.length && !unverified.length) return null;
  return <div role="alert" aria-label="Replacement core compatibility" style={{background: '#fffbeb', border: '1px solid #f4cc74', borderRadius: 8, padding: 12, color: '#854d0e', fontSize: 13, lineHeight: 1.5}}>
    <p style={{display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, margin: 0}}><AlertTriangle size={17} aria-hidden="true" style={{flexShrink: 0}} />
      {mismatches.length ? 'This core does not match the order requirements.' : 'Core compatibility could not be fully verified.'}
    </p>
    <ul style={{listStyle: 'disc', paddingLeft: 20, margin: '8px 0'}}>{[...mismatches, ...unverified].map(message => <li key={message}>{message}</li>)}</ul>
    <p style={{margin: 0}}>Check the core specifications before confirming. The replacement must pass Secondary Testing before Primary assignment.</p>
  </div>;
}
