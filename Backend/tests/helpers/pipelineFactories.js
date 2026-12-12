function futureDateISO(daysAhead = 14) {
  return new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000).toISOString();
}

function buildCTOrderPayload(overrides = {}) {
  const quantity = overrides.quantity || 2;
  return {
    clientName: 'Apex Power Grid Ltd',
    clientContactNo: '9876543210',
    transformerName: '11kV Multi-Core Indoor CT',
    transformerType: 'CT',
    quantity: 2,
    ratio: ['200/1', '100/1'],
    primaryCurrents: ['200', '100'],
    noOfCores: 3,
    coreDetails: [
      { coreType: 'Metering', accuracyClass: '0.5', vendorNo: '1', secondaryCurrent: '1' },
      { coreType: 'Protection', accuracyClass: '5P', vendorNo: '2', secondaryCurrent: '1' },
      { coreType: 'PS', accuracyClass: 'PS', vendorNo: '3', secondaryCurrent: '1' },
    ],
    coreVendors: {
      metering: [{ serialNo: 1, name: 'ABC Electricals' }],
      protection: [{ serialNo: 2, name: 'Precision Cores Pvt Ltd' }],
      ps: [{ serialNo: 3, name: 'Shakti Transformers' }],
    },
    nominalSystemVoltage: 11,
    burden: 15,
    deadline: futureDateISO(14),
    priority: 'High',
    ratedPrimaryCurrent: 200,
    ratedSecondaryCurrent: 1,
    voltageRating: '11kV',
    ratedPrimaryVoltage: '11kV',
    ratedSecondaryVoltage: '110V',
    instructions: 'Automated end-to-end CT test order',
    isStandard: 'Standard',
    indoorOutdoor: 'Indoor',
    insulationType: 'Epoxy Resin',
    tankType: 'Dry Type',
    stc: '26.2kA / 3s',
    accuracyClass: '0.5',
    assignments: [
      { testerName: 'Core Tester One', stage: 'core', unitRange: { from: 1, to: quantity } },
      { testerName: 'Secondary Tester One', stage: 'secondary', unitRange: { from: 1, to: quantity } },
      { testerName: 'Primary Tester One', stage: 'primary', unitRange: { from: 1, to: quantity } },
      { testerName: 'Heating Operator One', stage: 'heating', unitRange: { from: 1, to: quantity } },
      { testerName: 'Final Tester One', stage: 'final', unitRange: { from: 1, to: quantity } },
    ],
    ...overrides,
  };
}

function buildPTOrderPayload(overrides = {}) {
  const quantity = overrides.quantity || 2;
  return {
    clientName: 'Metro Substation Corp',
    clientContactNo: '9123456789',
    transformerName: '33kV Inductive Potential Transformer',
    transformerType: 'PT',
    quantity: 2,
    ratio: ['33000/110'],
    primaryCurrents: ['33000'],
    noOfCores: 2,
    coreDetails: [
      { coreType: 'Metering', accuracyClass: '0.5', vendorNo: '1', secondaryCurrent: '110V' },
      { coreType: 'Protection', accuracyClass: '3P', vendorNo: '2', secondaryCurrent: '110V' },
    ],
    coreVendors: {
      metering: [{ serialNo: 1, name: 'ABC Electricals' }],
      protection: [{ serialNo: 2, name: 'Precision Cores Pvt Ltd' }],
      ps: [],
    },
    nominalSystemVoltage: 33,
    burden: 50,
    deadline: futureDateISO(21),
    priority: 'Medium',
    voltageRating: '33kV',
    ratedPrimaryVoltage: '33kV',
    ratedSecondaryVoltage: '110V',
    instructions: 'Automated end-to-end PT test order',
    isStandard: 'Standard',
    indoorOutdoor: 'Outdoor',
    insulationType: 'Oil Cooled',
    tankType: 'Hermetically Sealed',
    accuracyClass: '0.5',
    assignments: [
      { testerName: 'PT Pretester One', stage: 'pt_pretest', unitRange: { from: 1, to: quantity } },
      { testerName: 'Heating Operator One', stage: 'heating', unitRange: { from: 1, to: quantity } },
      { testerName: 'PT Tester One', stage: 'pt', unitRange: { from: 1, to: quantity } },
    ],
    ...overrides,
  };
}

function buildCoreMeteringPayload({
  orderId,
  batchId,
  isPreTest = false,
  internalCoreIds = [],
  vendorName = 'ABC Electricals',
  resultMode = 'P', // 'P' | 'F' | 'PARTIAL'
}) {
  const readings = internalCoreIds.map((coreId, idx) => {
    const res =
      resultMode === 'PARTIAL'
        ? idx === 0
          ? 'P'
          : undefined
        : resultMode;
    const isFail = res === 'F';
    return {
      date: new Date().toISOString(),
      vendorCoreNo: `V-M-${idx + 1}`,
      internalCoreNo: coreId,
      measuredMa: isFail ? [22.5, 45.0, 60.0, 88.0] : [8.4, 15.2, 22.0, 29.5],
      ...(res ? { result: res, status: res === 'P' ? 'PASS' : 'FAIL' } : { status: 'PENDING' }),
    };
  });

  return {
    ...(isPreTest ? { batchId, isPreTest: true } : { orderId, isPreTest: false }),
    coreType: 'Metering',
    vendorName,
    testSetup: {
      coreMaterial: 'TOROIDAL CORE NANO CRYSTALLINE',
      coreSizeMm: { id: 60, od: 100, height: 45 },
      turnsUsed: 100,
      areaSqCm: 9.0,
      mmp: 25.13,
    },
    testLimits: {
      bsatGauss: [1000, 3000, 5000, 7000],
      setMilliVolt: [93.19, 277.64, 465.96, 652.34],
      leLimitMa: [17.14, 34.28, 42.86, 56.73],
    },
    readings,
  };
}

function buildCoreProtectionPayload({
  orderId,
  batchId,
  isPreTest = false,
  coreType = 'Protection',
  internalCoreIds = [],
  vendorName = 'Precision Cores Pvt Ltd',
  resultMode = 'P',
}) {
  const readings = internalCoreIds.map((coreId, idx) => {
    const res = resultMode === 'PARTIAL' ? (idx === 0 ? 'P' : undefined) : resultMode;
    const isFail = res === 'F';
    return {
      date: new Date().toISOString(),
      vendorCoreNo: `V-${coreType.slice(0, 2).toUpperCase()}-${idx + 1}`,
      internalCoreNo: coreId,
      value: isFail ? 120.5 : 14.2,
      measuredMa: isFail ? [120.5] : [14.2],
      ...(res ? { result: res, status: res === 'P' ? 'PASS' : 'FAIL' } : { status: 'PENDING' }),
    };
  });

  return {
    ...(isPreTest ? { batchId, isPreTest: true } : { orderId, isPreTest: false }),
    coreType,
    vendorName,
    testSetup: {
      description: 'M4CRGO',
      coreSizeMm: { id: 65, od: 110, height: 50 },
      turnsUsed: 50,
      areaSqCm: 11.25,
      mmp: 27.49,
    },
    testSpecification: {
      fluxTesla: 1.5,
      voltageV: 24.5,
      iexLimitMa: 35.0,
    },
    testLimits: {
      bsatGauss: [15000],
      setMilliVolt: [2450],
      leLimitMa: [35.0],
    },
    readings,
  };
}

function buildMeteringResultBlocks({ ratios = ['200/1'], accuracyClass = '0.5', pass = true }) {
  return ratios.map((ratioValue) => ({
    ratioValue,
    accuracyClass,
    rows: [
      {
        current: '120%',
        r100: pass ? '0.12' : '0.85',
        p100: pass ? '5.2' : '45.0',
        r25: pass ? '0.10' : '0.82',
        p25: pass ? '4.8' : '42.0',
      },
      {
        current: '100%',
        r100: pass ? '0.09' : '0.79',
        p100: pass ? '4.1' : '38.0',
        r25: pass ? '0.08' : '0.75',
        p25: pass ? '3.9' : '36.0',
      },
      {
        current: '20%',
        r100: pass ? '0.18' : '0.95',
        p100: pass ? '8.0' : '55.0',
        r25: pass ? '0.16' : '0.92',
        p25: pass ? '7.5' : '52.0',
      },
      {
        current: '5%',
        r100: pass ? '0.25' : '1.90',
        p100: pass ? '12.0' : '99.0',
        r25: pass ? '0.22' : '1.80',
        p25: pass ? '11.0' : '95.0',
      },
    ],
  }));
}

function buildProtectionResults({ ratioValue = '200/1', protectionClass = '5P', pass = true }) {
  return [
    {
      ratioValue,
      protectionClass,
      burden100_1: '15VA',
      burden100_2: '15VA',
      resistance: '0.42',
      secondaryLimitingVtg: '150V',
      excitationCurrent: '18.5',
      ratioError100: pass ? 0.25 : 1.85,
      phaseError: pass ? 12 : 75,
      compositeError: pass ? 1.1 : 6.4,
    },
  ];
}

function buildPSResults({ ratioValue = '200/1', pass = true }) {
  return [
    {
      ratioValue,
      turnRatioError: pass ? '0.10' : '0.60',
      resistance: '0.55',
      vk: '210',
      vkVal: '231',
      iexVk: '14.2',
      iex11Vk: '21.0',
      isPass: pass,
    },
  ];
}

function buildFinalElectricalPayload(overrides = {}) {
  return {
    meggarPrimaryToSecondary: '2500 MOhm',
    meggarPrimaryToEarth: '2500 MOhm',
    meggarSecondaryToEarth: '1200 MOhm',
    meggarCoreToCore: '600 MOhm',
    polarityResult: 'Pass',
    hvSecondaryWinding: 'Pass',
    hvPrimaryWinding: 'Pass',
    hvBetweenCore: 'Pass',
    ovitTest: 'Pass',
    ...overrides,
  };
}

function buildHeatingRecordPayload(orderId, transformers, transformerType = '11KV_CT') {
  const today = new Date().toISOString().slice(0, 10);
  return {
    orderId: String(orderId),
    transformerType,
    blocks: transformers.map((t, idx) => ({
      transformerId: String(t._id),
      groupNo: `G-${idx + 1}`,
      serialNumber: t.uniqueId,
      startDate: today,
      leftInputs: [
        { col1: 'Ambient', col2: '28C' },
        { col1: 'Oven Set', col2: '110C' },
        { col1: 'Vacuum', col2: '1.2 mbar' },
        { col1: 'Batch', col2: 'H-01' },
      ],
      processSteps: [
        {
          process: 'Pre-Heating',
          duration: '4 hrs',
          startDate: today,
          startTime: '08:00',
          endDate: today,
          endTime: '12:00',
          remarks: 'Uniform core temp',
        },
        {
          process: 'Vacuum Drying & Casting',
          duration: '6 hrs',
          startDate: today,
          startTime: '12:00',
          endDate: today,
          endTime: '18:00',
          remarks: 'Within tolerance',
        },
      ],
      preparedBy: 'Heating Operator One',
      productionManager: 'Test Admin',
      verifiedBy: 'Test Admin',
      date: today,
    })),
  };
}

function buildPTPretestReportData({ ratio = '33000/110', accuracyClass = '0.5', pass = true } = {}) {
  return {
    testedBy: 'PT Pretester One',
    date: new Date().toISOString().slice(0, 10),
    preTesting: {
      testedBy: 'PT Pretester One',
      date: new Date().toISOString().slice(0, 10),
      core1: {
        coreType: 'Metering',
        accuracyClass,
        ratio,
        burden100: '50VA',
        ratioError100: pass ? '0.12' : '0.95',
        phaseError100: pass ? '6.5' : '45.0',
        ratioError25: pass ? '0.10' : '0.88',
        phaseError25: pass ? '5.2' : '40.0',
        result: pass ? 'Pass' : 'Fail',
      },
      core2: {
        coreType: 'Protection',
        accuracyClass: '3P',
        ratio,
        burden100: '50VA',
        ratioError100: pass ? '0.45' : '4.20',
        phaseError100: pass ? '18.0' : '150.0',
        result: pass ? 'Pass' : 'Fail',
      },
    },
  };
}

function buildPTFinalReportData({ ratio = '33000/110', accuracyClass = '0.5', pass = true } = {}) {
  return {
    testedBy: 'PT Tester One',
    date: new Date().toISOString().slice(0, 10),
    finalTesting: {
      leakage: 'Nil',
      terminalMarking: 'OK',
      polarityTesting: 'Pass',
      insulationResistance: '2500 MOhm',
      hvPrimary: '70kV / 1 min Pass',
      hvSecondary: '3kV / 1 min Pass',
      inducedOverVoltage: 'Pass',
    },
    accuracyTest: {
      core1: {
        coreType: 'Metering',
        accuracyClass,
        ratio,
        100: {
          ratioError100: pass ? '0.11' : '0.82',
          phaseError100: pass ? '5.4' : '38.0',
        },
        25: {
          ratioError25: pass ? '0.09' : '0.78',
          phaseError25: pass ? '4.8' : '34.0',
        },
      },
      core2: {
        coreType: 'Protection',
        accuracyClass: '3P',
        ratio,
        100: {
          ratioError100: pass ? '0.35' : '3.80',
          phaseError100: pass ? '15.0' : '145.0',
        },
      },
    },
  };
}

function buildInspectionReportPayload(unitId, type = 'CT') {
  return {
    unitId,
    inspector: type === 'PT' ? 'PT Tester One' : 'Final Tester One',
    inspectionDate: new Date().toISOString().slice(0, 10),
    visualCheck: 'OK',
    nameplateVerification: 'OK',
    terminalCheck: 'OK',
    polarityCheck: 'Pass',
    hvWithstand: 'Pass',
    remarks: `Automated ${type} inspection completed`,
  };
}

module.exports = {
  buildCTOrderPayload,
  buildPTOrderPayload,
  buildCoreMeteringPayload,
  buildCoreProtectionPayload,
  buildMeteringResultBlocks,
  buildProtectionResults,
  buildPSResults,
  buildFinalElectricalPayload,
  buildHeatingRecordPayload,
  buildPTPretestReportData,
  buildPTFinalReportData,
  buildInspectionReportPayload,
};
