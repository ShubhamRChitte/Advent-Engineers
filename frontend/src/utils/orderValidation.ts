export const orderFieldLabels: Record<string, string> = { clientName: 'Client Name', clientContact: 'Contact No', quantity: 'Quantity', numberOfCores: 'Number of cores', transformerType: 'Type', isStandard: 'IS Standard', voltageRating: 'Nominal System Voltage', burden: 'Burden', ratedPrimaryVoltage: 'Primary Voltage', ratedSecondaryVoltage: 'Secondary Voltage', primaryCurrents: 'Primary Current', coreConfigs: 'Core vendors', coreAccuracy: 'Core accuracy classes' };
export function validateOrderField(field: string, value: string, complete = true): string | null {
  const text = String(value ?? '').trim();
  if (field === 'clientContact') {
    if (complete && !text) return 'Contact No is required';
    if (text && !/^\d+$/.test(text)) return 'Contact number must contain digits only.';
    return (text.length > 10 || (complete && text.length !== 10)) ? 'Contact number must be 10 digits.' : null;
  }
  if (field === 'quantity') return !Number.isInteger(Number(text)) || Number(text) < 1 ? 'Enter a whole quantity greater than zero.' : null;
  if (field === 'numberOfCores') return !Number.isInteger(Number(text)) || Number(text) < 1 || Number(text) > 5 ? 'Number of cores must be 1-5' : null;
  return orderFieldLabels[field] && !text ? orderFieldLabels[field] + ' is required' : null;
}
