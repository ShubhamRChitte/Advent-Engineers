describe('Order accuracy class display', () => {
  let info;
  beforeAll(async () => {info = (await import('../../frontend/src/utils/orderCoreClassInfo.ts')).orderCoreClassInfo;});
  it('preserves the explicit requirement instead of replacing it with a tested class', () => {
    expect(info([{coreType: 'Protection', accuracyClass: '10P'}], 0, [{testHistory: {secondary_test: {protection_results: [{protectionClass: '5P'}]}}}])).toEqual({requiredClass: '10P', testedClasses: []});
  });
  it('keeps a blank requirement distinct from a known tested class', () => {
    expect(info([{coreType: 'Protection', accuracyClass: ''}], 0, [{testHistory: {secondary_test: {protection_results: [{protectionClass: '5P'}]}}}])).toEqual({requiredClass: '', testedClasses: ['5P']});
  });
  it('does not invent a PS requirement from its type or an empty test record', () => {
    expect(info([{coreType: 'PS', accuracyClass: ''}], 0, [{testHistory: {secondary_test: {ps_results: [{turnRatioError: '0'}]}}}])).toEqual({requiredClass: '', testedClasses: []});
  });
  it('matches repeated types to their assigned slots instead of borrowing another core class', () => {
    const details = [{coreType: 'Protection'}, {coreType: 'Protection'}];
    const unit = {testHistory: {secondary_test: {coreAssignments: [{coreNumber: 1, coreType: 'protection', coreId: 'A'}, {coreNumber: 2, coreType: 'protection', coreId: 'B'}], protection_results: [{internalCoreNo: 'B', protectionClass: '10P'}, {internalCoreNo: 'A', protectionClass: '5P'}]}}};
    expect(info(details, 0, [unit]).testedClasses).toEqual(['5P']);
    expect(info(details, 1, [unit]).testedClasses).toEqual(['10P']);
  });
});
