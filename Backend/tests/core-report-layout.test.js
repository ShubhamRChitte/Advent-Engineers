describe('Replacement report row placement', () => {
  let layout;
  beforeAll(async () => {layout = (await import('../../frontend/src/utils/coreReportLayout.ts')).coreReportLayout;});
  const sheet = (id, overrides = {}) => ({coreType: 'PS', testedBy: 'Tester', testSetup: {coreMaterial: 'M4CRGO', coreSizeMm: {id: 110, od: 210, height: 60}, turnsUsed: 10, areaSqCm: 29.1, mmp: 50.24}, testSpecification: {fluxTesla: 1.5, voltageV: 7.04, iexLimitMa: 1150}, tableData: [{internalCoreNo: id, value: 0, vendorCoreNo: id + ' vendor', date: '23/12/2026', result: 'P'}], ...overrides});
  const order = () => ({reportData: [sheet('EXISTING'), sheet('REPLACEMENT')], coreReplacements: [{newCoreId: 'REPLACEMENT'}]});
  it('appends the original replacement row without mutating saved reports or changing zero', () => {
    const input = order(), before = structuredClone(input);
    const result = layout(input, 'append');
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].tableData.map(row => row.internalCoreNo)).toEqual(['EXISTING', 'REPLACEMENT']);
    expect(result.groups[0].tableData[1]).toEqual(input.reportData[1].tableData[0]);
    expect(input).toEqual(before);
  });
  it('keeps a separate-sheet option', () => {expect(layout(order(), 'separate').groups).toHaveLength(2);});
  it.each(['specification', 'tester', 'missing'])('keeps %s differences on their own sheets', kind => {
    const input = order();
    if (kind === 'tester') input.reportData[1].testedBy = 'Other tester';
    if (kind === 'specification') input.reportData[1].testSetup.turnsUsed = 27;
    if (kind === 'missing') input.reportData.forEach(group => delete group.testSetup.mmp);
    expect(layout(input, 'append')).toMatchObject({groups: {length: 2}, separateReplacementIds: ['REPLACEMENT']});
  });
  it('appends after a full page without dropping a row or duplicating a replacement', () => {
    const input = order();
    input.reportData[0].tableData = Array.from({length: 14}, (_, index) => ({internalCoreNo: 'OLD-' + index, value: index}));
    const result = layout(input, 'append');
    expect(result.groups[0].tableData).toHaveLength(15);
    expect(result.groups[0].tableData[14].internalCoreNo).toBe('REPLACEMENT');
    expect(layout({...input, reportData: result.groups}, 'append').groups[0].tableData).toHaveLength(15);
  });
});
