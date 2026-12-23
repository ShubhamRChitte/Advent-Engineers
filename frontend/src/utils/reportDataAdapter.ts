/**
 * Report Data Adapter
 * 
 * Maps various data shapes from different parts of the application
 * into the universal UnifiedCoreReportData interface.
 * 
 * This adapter layer ensures zero breaking changes to existing consumers:
 * - CoreTestingForm → CoreReportPrint → adapter → UnifiedCoreReport
 * - ReportPage → PrintableCoreReport → adapter → UnifiedCoreReport
 * - AdminReportViewPage → PrintableCoreReport → adapter → UnifiedCoreReport
 * - CoreTestingReport → PrintableCoreReport → adapter → UnifiedCoreReport
 */

import { coreTestSpecification, reportValue } from './reportValues';

// ---------- Universal Interface ----------

export interface BSATColumnData {
  id: string;
  bsatValue: string;
  setMvValue: string;
  leLimitValue: string;
}

export interface ReportRowData {
  date: string;
  vendorCoreNo: string;
  internalCoreNo: string;
  dynamicValues: Record<string, string>;
  remark: string;
}

export interface UnifiedCoreReportData {
  // Header metadata
  reportDate: string;
  orderId: string;
  clientName: string;
  batchId: string;
  tataRef: string;
  coreType: 'Metering' | 'PS' | 'Protection';
  materialType: string;

  // Specifications
  coreSize: { id: string; od: string; ht: string };
  turnsUsed: string;
  areaSqCm: string;
  mmp: string;

  // BSAT columns (dynamic count)
  bsatColumns: BSATColumnData[];

  // Data rows
  rows: ReportRowData[];

  // Signatures
  testedBy: string;
  authorizedSignatory: string;
}

// ---------- Adapter 1: From CoreReportPrintProps ----------
// Used by CoreTestingForm.tsx

interface CoreReportPrintInput {
  order: any;
  coreType: 'Metering' | 'PS' | 'Protection';
  specs: any;
  rows: Array<{
    date: string;
    coreVendorNo: string;
    internalCoreNo: string;
    dynamicValues: Record<string, string>;
    remark: string;
  }>;
  bsatColumns: Array<{
    id: string;
    bsatValue: string;
    setMvValue: string;
    leLimitValue: string;
  }>;
  testDate: string;
  testBy: string;
  authorizedSignatory: string;
  tataRef?: string | undefined;
  materialType: string;
}

export function fromCoreReportPrintProps(input: CoreReportPrintInput): UnifiedCoreReportData {
  const { order, coreType, specs, rows, bsatColumns, testDate, testBy, authorizedSignatory, tataRef, materialType } = input;

  // Resolve order ID safely
  const orderId = order?.jobId || order?.mainOrderId || order?.orderId || '';
  const clientName = order?.clientName || order?.client || '';
  const batchId = order?.jobId || '';

  return {
    reportDate: testDate,
    orderId,
    clientName,
    batchId,
    tataRef: tataRef || '',
    coreType,
    materialType: materialType || 'TOROIDAL CORE NANO CRYSTALLINE',

    coreSize: {
      id: reportValue(specs?.coreSize1),
      od: reportValue(specs?.coreSize2),
      ht: reportValue(specs?.coreSize3),
    },
    turnsUsed: reportValue(specs?.turnUsed),
    areaSqCm: reportValue(specs?.area),
    mmp: reportValue(specs?.mmp),

    bsatColumns: bsatColumns.map(col => ({
      id: col.id,
      bsatValue: col.bsatValue,
      setMvValue: col.setMvValue,
      leLimitValue: col.leLimitValue,
    })),

    rows: rows.map(row => ({
      date: row.date,
      vendorCoreNo: row.coreVendorNo,
      internalCoreNo: row.internalCoreNo,
      dynamicValues: row.dynamicValues || {},
      remark: row.remark,
    })),

    testedBy: testBy,
    authorizedSignatory,
  };
}

// ---------- Adapter 2: From PrintableCoreReportProps ----------
// Used by ReportPage, AdminReportViewPage, CoreTestingReport

interface PrintableCoreReportInput {
  order: any;
  coreData: any;
}

export function fromPrintableCoreReportProps(input: PrintableCoreReportInput): UnifiedCoreReportData {
  const { order, coreData } = input;

  if (!coreData) {
    return createEmptyReport();
  }

  const isProtection = coreData.coreType === 'Protection' || coreData.coreType === 'PS';
  const coreType: 'Metering' | 'PS' | 'Protection' = 
    coreData.coreType === 'PS' ? 'PS' : 
    coreData.coreType === 'Protection' ? 'Protection' : 'Metering';

  const testSetup = coreData.testSetup || {};
  const testLimits = coreData.testLimits || {};
  const testSpec = coreTestSpecification(coreData.testSpecification);
  const tableData = Array.isArray(coreData.tableData) ? coreData.tableData : [];

  // Build BSAT columns
  let bsatColumns: BSATColumnData[] = [];

  if (isProtection) {
    // Protection/PS: single column from testSpecification
    bsatColumns = [{
      id: '1',
      bsatValue: reportValue(testSpec.fluxTesla),
      setMvValue: reportValue(testSpec.voltageV),
      leLimitValue: reportValue(testSpec.iexLimitMa),
    }];
  } else {
    // Metering: multiple BSAT columns from testLimits
    const bsatGauss = Array.isArray(testLimits.bsatGauss) ? testLimits.bsatGauss : [];
    const setMv = Array.isArray(testLimits.setMilliVolt) ? testLimits.setMilliVolt : [];
    const leLimit = Array.isArray(testLimits.leLimitMa) ? testLimits.leLimitMa : [];
    const columnCount = Math.max(bsatGauss.length, setMv.length, leLimit.length) || 4;

    bsatColumns = Array.from({ length: columnCount }, (_, i) => ({
      id: String(i + 1),
      bsatValue: reportValue(bsatGauss[i]),
      setMvValue: reportValue(setMv[i]),
      leLimitValue: reportValue(leLimit[i]),
    }));
  }

  // Map table data to rows
  const rows: ReportRowData[] = tableData.map((test: any) => {
    const dynamicValues: Record<string, string> = {};

    if (isProtection) {
      // Protection: single "value" field
      dynamicValues['1'] = reportValue(test.value ?? test.measuredMa?.[0]);
    } else {
      // Metering: map measuredMa array to column IDs
      const measured = test.measuredMa || [];
      bsatColumns.forEach((col, i) => {
        dynamicValues[col.id] = reportValue(measured[i]);
      });
    }

    return {
      date: test.date || '',
      vendorCoreNo: test.vendorCoreNo || '',
      internalCoreNo: test.internalCoreNo || '',
      dynamicValues,
      remark: test.result || test.remark || '',
    };
  });

  const tataRef = order?.tataRef || '';

  return {
    reportDate: coreData.tableData?.find((row: any) => row.date)?.date || 'Not recorded',
    orderId: order?.jobId || '',
    clientName: order?.clientName || order?.client || '',
    batchId: order?.batchId || order?.jobId || '',
    tataRef,
    coreType,
    materialType: reportValue(testSetup.coreMaterial || testSetup.description || coreData.materialType || coreData.coreName || coreData.coreType),

    coreSize: {
      id: reportValue(testSetup.coreSizeMm?.id),
      od: reportValue(testSetup.coreSizeMm?.od),
      ht: reportValue(testSetup.coreSizeMm?.height),
    },
    turnsUsed: reportValue(testSetup.turnsUsed),
    areaSqCm: reportValue(testSetup.areaSqCm),
    mmp: reportValue(testSetup.mmp),

    bsatColumns,
    rows,
    testedBy: coreData.testedBy || 'Not recorded',
    authorizedSignatory: coreData.authorizedSignatory || 'Not recorded',
  };
}

// ---------- Empty Report Fallback ----------

function createEmptyReport(): UnifiedCoreReportData {
  return {
    reportDate: 'Not recorded',
    orderId: '',
    clientName: '',
    batchId: '',
    tataRef: '',
    coreType: 'Metering',
    materialType: '',
    coreSize: { id: '', od: '', ht: '' },
    turnsUsed: '',
    areaSqCm: '',
    mmp: '',
    bsatColumns: [],
    rows: [],
    testedBy: '',
    authorizedSignatory: '',
  };
}
