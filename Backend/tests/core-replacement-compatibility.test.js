describe('Replacement stock compatibility warnings', () => {
  let check;
  beforeAll(async () => {check = (await import('../../frontend/src/utils/coreReplacementCompatibility.ts')).coreReplacementCompatibility;});
  const order = {ratio: ['200/1', '100/1'], burden: 15, coreDetails: [{coreType: 'Metering', accuracyClass: '0.5'}, {coreType: 'Protection', accuracyClass: '5P'}]};
  const stock = {coreType: 'Metering', specifications: {class: ' 0.5 ', ratio: '200/1 - 100/1', burden: '15.0 VA'}};
  it('accepts all recorded matching requirements despite harmless formatting', () => {
    expect(check(stock, order, 1, 'Metering')).toEqual({mismatches: [], unverified: []});
  });
  it('names class, ratio and burden differences instead of marking the core compatible', () => {
    const warnings = check({...stock, specifications: {class: '0.2', ratio: '300/1', burden: '5'}}, order, 1, 'Metering');
    expect(warnings.mismatches).toHaveLength(3);
    expect(warnings.mismatches.join(' ')).toMatch(/requires 0.5.*selected core is 0.2/);
  });
  it('warns about missing metadata without inventing a mismatch', () => {
    expect(check({coreType: 'Metering'}, order, 1, 'Metering')).toMatchObject({mismatches: [], unverified: {length: 3}});
  });
  it('uses the actual core slot for repeated types', () => {
    const multiple = {...order, coreDetails: [{coreType: 'Metering', accuracyClass: '0.5'}, {coreType: 'Metering', accuracyClass: '0.2'}]};
    expect(check(stock, multiple, 2, 'Metering').mismatches[0]).toMatch(/requires 0.2/);
  });
  it('does not guess a Protection class when the order leaves it unspecified', () => {
    const blank = {...order, coreDetails: [{coreType: 'Protection', accuracyClass: ''}]};
    const result = check({...stock, coreType: 'Protection', specifications: {...stock.specifications, class: '5P'}}, blank, 1, 'Protection');
    expect(result.mismatches).toEqual([]);
    expect(result.unverified).toEqual(['The order does not specify the accuracy class for this Protection slot.']);
  });
  it('checks physical dimensions against the original core snapshot, including stock with unknown dimensions', () => {
    const snapshot = {...order, reportData: [{coreType: 'Metering', testSetup: {coreSizeMm: {id: 115, od: 145, height: 35}}, tableData: [{internalCoreNo: 'OLD'}]}]};
    expect(check({...stock, testSetup: {coreSizeMm: {id: 110, od: 210, height: 60}}}, snapshot, 1, 'Metering', 'OLD').mismatches[0]).toMatch(/Core dimensions.*115 \/ 145 \/ 35.*110 \/ 210 \/ 60/);
    expect(check(stock, snapshot, 1, 'Metering', 'OLD').unverified[0]).toMatch(/incomplete dimensions/);
    expect(check({...stock, testSetup: {coreSizeMm: {id: '115', od: '145', height: '35'}}}, snapshot, 1, 'Metering', 'OLD')).toEqual({mismatches: [], unverified: []});
  });
});
