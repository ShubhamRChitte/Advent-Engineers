import { formatDate } from '@/utils/formatDate';
import { useSaveBeforeLeave } from '../../utils/useSaveBeforeLeave';
import { ResponsiveReport } from '../common/ResponsiveReport';
import { useMachineBridge } from '@/utils/useMachineBridge';
import { applyPTReading } from '@/utils/machineReadings';
import { MachineBridgeStatus } from '../common/MachineBridgeStatus';
import { useState, useEffect, useRef } from 'react';
import { useReactToPrint } from 'react-to-print';
import axios from '@/utils/axiosConfig';
import { Card } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Save, AlertCircle, ArrowLeft, AlertTriangle, Edit3, Printer, CheckCircle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { usePTTimer } from '../../utils/usePTTimer';
import { PTTimerBadge } from './PTTimerBadge';
import { PTPretestPrintableReport } from './PTPretestPrintableReport';

export function validatePTMeteringUI(accClass: string, ratioErrorStr: string, phaseErrorStr: string, meteringLimits: any) {
  if (!meteringLimits) return { isPass: undefined, reason: null };
  if ((!ratioErrorStr || String(ratioErrorStr).trim() === '') && (!phaseErrorStr || String(phaseErrorStr).trim() === '')) {
    return { isPass: undefined, reason: null };
  }
  
  const normalizedClass = accClass ? accClass : "0.5";
  const limitConfig = meteringLimits[normalizedClass] || meteringLimits['0.5'];

  if (!limitConfig) return { isPass: true, reason: null };

  let isPass = true;
  let reasons: string[] = [];

  if (ratioErrorStr && String(ratioErrorStr).trim() !== '') {
    const rVal = parseFloat(String(ratioErrorStr));
    if (!isNaN(rVal) && Math.abs(rVal) >= limitConfig.ratioLimit) {
      isPass = false;
      reasons.push(`Ratio Error (${rVal}%) exceeds ±${limitConfig.ratioLimit}%`);
    }
  }

  if (limitConfig.phaseLimit !== null && phaseErrorStr && String(phaseErrorStr).trim() !== '') {
    const pVal = parseFloat(String(phaseErrorStr));
    if (!isNaN(pVal) && Math.abs(pVal) >= limitConfig.phaseLimit) {
      isPass = false;
      reasons.push(`Phase Error (${pVal}m) exceeds ±${limitConfig.phaseLimit}m`);
    }
  }

  return { isPass, reason: reasons.length > 0 ? reasons.join('; ') : null };
}

export function validatePTProtectionUI(accClass: string, ratioErrorStr: string, phaseErrorStr: string, protectionLimits: any) {
  if (!protectionLimits) return { isPass: undefined, reason: null };
  if ((!ratioErrorStr || String(ratioErrorStr).trim() === '') && (!phaseErrorStr || String(phaseErrorStr).trim() === '')) {
    return { isPass: undefined, reason: null };
  }
  
  const normalizedClass = accClass && accClass.includes('6P') ? '6P' : '3P'; // Default to 3P if unknown protection
  const limitConfig = protectionLimits[normalizedClass] || protectionLimits['3P'];

  if (!limitConfig) return { isPass: true, reason: null };

  let isPass = true;
  let reasons: string[] = [];

  if (ratioErrorStr && String(ratioErrorStr).trim() !== '') {
    const rVal = parseFloat(String(ratioErrorStr));
    if (!isNaN(rVal) && Math.abs(rVal) >= limitConfig.ratioLimit) {
      isPass = false;
      reasons.push(`Ratio Error (${rVal}%) exceeds ±${limitConfig.ratioLimit}%`);
    }
  }

  if (phaseErrorStr && String(phaseErrorStr).trim() !== '') {
    const pVal = parseFloat(String(phaseErrorStr));
    if (!isNaN(pVal) && Math.abs(pVal) >= limitConfig.phaseLimit) {
      isPass = false;
      reasons.push(`Phase Error (${pVal}m) exceeds ±${limitConfig.phaseLimit}m`);
    }
  }

  return { isPass, reason: reasons.length > 0 ? reasons.join('; ') : null };
}

interface PTPretestReportProps {
  order: any; // The selected order from the list
  transformer: any; // The specific transformer to test
  onBack: () => void;
  user: any; // The logged-in PT Testing Engineer user
  noTimer?: boolean; // If true, skip timer entirely (used for failed transformer retesting)
  onApproveSuccess?: () => void; // Called after successful approval (e.g. to remove from failed list)
}

export function PTPretestReport({ order, transformer, onBack, user, noTimer = false, onApproveSuccess }: PTPretestReportProps) {
  const [loading, setLoading] = useState(false);
  const [reportsData, setReportsData] = useState<Record<string, any>>({});
  const [isReadOnly, setIsReadOnly] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [invalidConfig, setInvalidConfig] = useState(false);

  // Failure Modal State
  const [showFailureModal, setShowFailureModal] = useState(false);
  const [failureReason, setFailureReason] = useState("");
  const [failingCoresInfo, setFailingCoresInfo] = useState<any[]>([]);
  const [hasAnyFailures, setHasAnyFailures] = useState(false);

  const [transformersData, setTransformersData] = useState<any[]>([]);
  const [activeCores, setActiveCores] = useState<string[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [coreClassesMap, setCoreClassesMap] = useState<Record<string, string>>({});

  const printRef = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const handlePrint = useReactToPrint({
    contentRef: printRef,
  });

  const [dbMeteringLimits, setDbMeteringLimits] = useState<any>(null);

  // ── PT Delay Timer (tracking-only, non-blocking) ─────────────────────────
  const { timeLeftMs, isOverdue, expectedMinutes, pauseTimer, endTimer } = usePTTimer({
    transformerId: transformer?._id || '',
    orderId:       order?._id || '',
    jobId:         order?.jobId || '',
    stage:         'pt_pretest',
    testerName:    user?.name || user?.fullName || 'PT Testing Engineer',
    role:          'pt-pretester',
    enabled:       !noTimer && !isReadOnly && !loading && transformersData.length > 0 && !!transformer?._id
  });
  const [dbProtectionLimits, setDbProtectionLimits] = useState<any>(null);

  useEffect(() => {
    const fetchLimits = async () => {
      try {
        const [metRes, protRes] = await Promise.all([
          axios.get(`/accuracy-limits/metering?transformerType=PT`, { withCredentials: true }),
          axios.get(`/accuracy-limits/protection?transformerType=PT`, { withCredentials: true })
        ]);

        if (Array.isArray(metRes.data)) {
          const metMap: any = {};
          metRes.data.forEach((item: any) => {
             // For PT, we take the first limit in the array since the UI doesn't track multiple loads yet
             if (item.limits && item.limits.length > 0) {
               metMap[item.accuracyClass] = { 
                 ratioLimit: item.limits[0].ratioLimit, 
                 phaseLimit: item.limits[0].phaseLimit 
               };
             }
          });
          setDbMeteringLimits(metMap);
        }

        if (Array.isArray(protRes.data)) {
          const protMap: any = {};
          protRes.data.forEach((item: any) => {
             protMap[item.protectionClass] = { 
               ratioLimit: item.maxCurrentError, 
               phaseLimit: item.maxPhaseError 
             };
          });
          setDbProtectionLimits(protMap);
        }
      } catch (err) {
        console.error("Error fetching PT accuracy limits:", err);
      }
    };
    fetchLimits();
  }, []);

  useEffect(() => {
    if (transformersData.length > 0 && !activeTabId) {
        setActiveTabId(transformersData[0]._id);
    }
  }, [transformersData]);
  
  // Configuration detection
  useEffect(() => {
    // 1. Validation check
    if (order.transformerType !== 'PT') {
        setInvalidConfig(true);
        return;
    }

    const cores = order.coreDetails || order.coreConfigs || [];
    
    let countMetering = 0;
    let countProtection = 0;
    let countPS = 0;
    
    const coresList: string[] = [];
    const classes: Record<string, string> = {};
    cores.forEach((core: any) => {
        const type = typeof core === 'string' ? core : core.coreType;
        const acc = typeof core === 'string' ? '' : core.accuracyClass;
        if (type?.toLowerCase() === 'metering') {
            countMetering++;
            const coreId = countMetering > 1 ? `metering${countMetering}` : 'metering';
            coresList.push(coreId);
            classes[coreId] = acc || order.accuracyClass || '0.2';
        }
        if (type?.toLowerCase() === 'protection') {
            countProtection++;
            const coreId = `protection${countProtection}`;
            coresList.push(coreId);
            classes[coreId] = acc || '3P';
        }
        if (type?.toLowerCase() === 'ps') {
            countPS++;
            const coreId = `ps${countPS}`;
            coresList.push(coreId);
            classes[coreId] = acc || 'PX';
        }
    });

    setCoreClassesMap(classes);
    setActiveCores(coresList);

    // 2. Fetch Transformer associated with this Order
    fetchTransformerData(coresList);
  }, [order]);

  const fetchTransformerData = async (coresList: string[]) => {
    try {
        setLoading(true);

        // Use the single transformer passed via props
        const responseList = [transformer];

        if (responseList.length > 0) {
            setTransformersData(responseList);
            
            let newReportsData: Record<string, any> = {};
            let anyReadOnly = false;

            for (const t of responseList) {
                const testRes = await axios.get(`/pt-pretests/${t._id}`, {
                    withCredentials: true
                });

                if (testRes.data.success && testRes.data.data) {
                    let savedData = testRes.data.data;
                    if (!savedData.preTesting) savedData.preTesting = {};
                    coresList.forEach(core => {
                        if (!savedData.preTesting[core]) {
                            savedData.preTesting[core] = { ratioError100: '', phaseError100: '', ratioError25: '', phaseError25: '' };
                        }
                    });

                    if (!savedData.accuracyTest) savedData.accuracyTest = {};
                    coresList.forEach(core => {
                        if (!savedData.accuracyTest[core]) {
                            if (core.startsWith('protection')) {
                                savedData.accuracyTest[core] = {
                                    '100': { ratioError100: '', phaseError100: '', ratioError25: '', phaseError25: '' },
                                };
                            } else {
                                savedData.accuracyTest[core] = {
                                    '120': { ratioError100: '', phaseError100: '', ratioError25: '', phaseError25: '' },
                                    '100': { ratioError100: '', phaseError100: '', ratioError25: '', phaseError25: '' },
                                    '80': { ratioError100: '', phaseError100: '', ratioError25: '', phaseError25: '' },
                                };
                            }
                        }
                    });

                    if (!isReadOnly && !savedData.testedBy) {
                        savedData.testedBy = user?.name || user?.fullName || 'Testing Engineer';
                    }
                    newReportsData[t._id] = savedData;
                    // Mark as readOnly if they actually saved test data
                    let hasSavedData = false;
                    Object.values(savedData.preTesting || {}).forEach((coreData: any) => {
                        if (coreData && (coreData.ratioError100 || coreData.phaseError100 || coreData.ratioError25 || coreData.phaseError25)) {
                            hasSavedData = true;
                        }
                    });
                    if (hasSavedData) {
                         anyReadOnly = true;
                    }
                } else {
                    // Initialize default empty structure
                    let defaultAccuracy: any = {};
                    coresList.forEach(core => {
                        const isProtection = core.startsWith('protection');
                        if (isProtection) {
                            defaultAccuracy[core] = {
                                '100': { ratioError100: '', phaseError100: '', ratioError25: '', phaseError25: '' },
                            };
                        } else {
                            defaultAccuracy[core] = {
                                '120': { ratioError100: '', phaseError100: '', ratioError25: '', phaseError25: '' },
                                '100': { ratioError100: '', phaseError100: '', ratioError25: '', phaseError25: '' },
                                '80': { ratioError100: '', phaseError100: '', ratioError25: '', phaseError25: '' },
                            };
                        }
                    });

                    let defaultPreTesting: any = {};
                    coresList.forEach(core => {
                        defaultPreTesting[core] = { ratioError100: '', phaseError100: '', ratioError25: '', phaseError25: '' };
                    });

                    newReportsData[t._id] = {
                        preTesting: defaultPreTesting,
                        finalTesting: {
                            leakage: '',
                            terminalMarking: 'OK',
                            polarityTesting: 'OK',
                            insulationResistance: 'OK',
                            primaryToSecondary: '10 GΩ',
                            primaryToEarth: '10 GΩ',
                            secondaryToEarth: '10 GΩ',
                            hvSecondary: 'OK',
                            hvPrimary: 'OK',
                            inducedOverVoltage: 'OK'
                        },
                        accuracyTest: defaultAccuracy,
                        testedBy: user?.name || user?.fullName || 'Testing Engineer',
                        signature: '',
                        date: formatDate(new Date())
                    };
                }
            }
            
            setReportsData(newReportsData);
            setIsReadOnly(anyReadOnly);
            
        } else {
            toast.error("No transformers found for this order.");
            setInvalidConfig(true);
        }
    } catch (err) {
        console.error("Failed to fetch transformer data", err);
        toast.error("Failed to load testing data");
    } finally {
        setLoading(false);
    }
  };

  const handleInputChange = (tId: string, section: string, field: string, value: string, subField?: string) => {
    if (isReadOnly) return;
    setReportsData((prev: any) => {
        const allData = { ...prev };
        let newData = { ...(allData[tId] || {}) };
        if (subField) {
            // Apply numeric filter for preTesting/accuracy fields
            const filteredValue = (section === 'preTesting' || section === 'accuracyTest') 
                ? value.replace(/[^0-9.\-+]/g, '') 
                : value;
            newData[section] = { ...newData[section] };
            newData[section][field] = { ...newData[section][field], [subField]: filteredValue };
        } else if (section) {
            newData[section] = { ...newData[section], [field]: value };
        } else {
            newData[field] = value;
        }
        allData[tId] = newData;
        return allData;
    });
  };

  const handleAccuracyChange = (tId: string, core: string, percentage: string, field: string, value: string) => {
    if (isReadOnly) return;
    setReportsData((prev: any) => {
        const allData = { ...prev };
        let newData = { ...(allData[tId] || {}) };
        
        if (!newData.accuracyTest) newData.accuracyTest = {};
        if (!newData.accuracyTest[core]) newData.accuracyTest[core] = {};
        if (!newData.accuracyTest[core][percentage]) newData.accuracyTest[core][percentage] = {};
        
        const filteredValue = value.replace(/[^0-9.\-+]/g, '');
        newData.accuracyTest[core] = { ...newData.accuracyTest[core] };
        newData.accuracyTest[core][percentage] = { ...newData.accuracyTest[core][percentage], [field]: filteredValue };
        
        allData[tId] = newData;
        return allData;
    });
  };

  const machineBridge = useMachineBridge({
    targetForm: 'PT_PRETEST',
    context: { transformerId: [activeTabId || '', transformersData.find(item => item._id === activeTabId)?.uniqueId].filter(Boolean) },
    onReadingReceived: reading => {
      if (isReadOnly || loading || saving || !activeTabId) return;
      setReportsData(previous => {
        const updated = applyPTReading(previous[activeTabId], reading, true);
        return updated === previous[activeTabId] ? previous : { ...previous, [activeTabId]: updated };
      });
    },
  });

  const markSaved = useSaveBeforeLeave(reportsData, undefined, !isReadOnly && !loading, saving);
  const handleSubmit = async () => {
    setSaving(true);
    try {
        if (transformersData.length === 0) {
            setSaving(false);
            return;
        }
        
        // Validation: Ensure all fields are filled
        for (const t of transformersData) {
            const rData = reportsData[t._id] || {};
            const pt = rData.preTesting || {};
            
            for (const core of activeCores) {
                const row = pt[core] || {};
                if (!row.ratioError100 || String(row.ratioError100).trim() === '' ||
                    !row.phaseError100 || String(row.phaseError100).trim() === '' ||
                    !row.ratioError25 || String(row.ratioError25).trim() === '' ||
                    !row.phaseError25 || String(row.phaseError25).trim() === '') {
                    
                    toast.error(`Please fill all Ratio and Phase errors for ${core} (100% & 25% Burden) before saving.`);
                    return;
                }
            }
        }

        const payloads = transformersData.map(t => {
            const rData = reportsData[t._id] || {};
            return {
                transformerId: t._id,
                orderId: order._id,
                reportData: rData
            };
        });

        // Wait for all to submit sequentially or in parallel
        const responses = await Promise.all(payloads.map(payload => 
            axios.post(`/pt-pretests/submit`, payload, { withCredentials: true })
        ));

        if (responses.every(r => r.data.success)) {
            markSaved();
            toast.success(`Successfully submitted ${payloads.length} PT core test reports.`);
            if (!noTimer) await pauseTimer(); // Pause and preserve cumulative active time until approval
            setIsReadOnly(true);
        }
    } catch (err: any) {
        console.error("Submission error", err);
        toast.error(err.response?.data?.message || "Failed to submit test reports");
    } finally {
        setSaving(false);
    }
  };

  const handleLogFailure = async () => {
    if (!failureReason.trim()) {
        toast.error("Please provide a reason for the failure.");
        return;
    }

    try {
        const payloads = failingCoresInfo.map(info => ({
            transformerId: info.transformerId,
            orderId: order._id,
            jobNumber: order.jobId,
            coreType: info.coreType,
            failureParameters: info.params,
            failureReason: failureReason,
            reportedBy: user?.name || user?.fullName || 'PT Testing Engineer'
        }));

        await Promise.all(payloads.map(payload => 
            axios.post(`/pt-pretests/failed`, payload, {
                withCredentials: true
            })
        ));

        toast.success("Failed cores logged successfully.");
        setShowFailureModal(false);
        setFailureReason("");
        setIsReadOnly(true);
    } catch (err: any) {
        console.error("Error logging failure:", err);
        toast.error(err.response?.data?.message || "Failed to log errors.");
    }
  };

  const parseStrictNumeric = (value: unknown) => {
    if (value === null || value === undefined) return NaN;
    const trimmed = String(value).trim();
    if (!trimmed || trimmed.toUpperCase() === 'N/A') return NaN;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : NaN;
  };

  const getPTPretestApprovalError = (reportDataLocal: any): string | null => {
    if (activeCores.length === 0) {
      return 'No PT cores are configured for this order.';
    }
    if (!dbMeteringLimits || !dbProtectionLimits) {
      return 'Accuracy limits are still loading. Please wait and try again.';
    }

    for (const core of activeCores) {
      const isProtection = core.startsWith('protection');
      const isPS = core.startsWith('ps');
      let currentCoreClass = coreClassesMap[core] || order.accuracyClass || '0.2';
      if (isProtection && !coreClassesMap[core]) currentCoreClass = '3P';
      if (isPS && !coreClassesMap[core]) currentCoreClass = 'PX';

      const rowDataPre = reportDataLocal?.preTesting?.[core];
      if (!rowDataPre) {
        return `Missing required PT Pretesting readings for ${core}.`;
      }

      const burdens = [
        { label: '100% Burden', ratioField: 'ratioError100', phaseField: 'phaseError100' },
        { label: '25% Burden', ratioField: 'ratioError25', phaseField: 'phaseError25' }
      ];

      for (const burden of burdens) {
        const ratioRaw = rowDataPre[burden.ratioField];
        const phaseRaw = rowDataPre[burden.phaseField];
        if (!Number.isFinite(parseStrictNumeric(ratioRaw))) {
          return `Missing or invalid Ratio Error for ${core} (${burden.label}).`;
        }
        if (!Number.isFinite(parseStrictNumeric(phaseRaw))) {
          return `Missing or invalid Phase Error for ${core} (${burden.label}).`;
        }

        const validation = isProtection
          ? validatePTProtectionUI(currentCoreClass, ratioRaw, phaseRaw, dbProtectionLimits)
          : validatePTMeteringUI(currentCoreClass, ratioRaw, phaseRaw, dbMeteringLimits);

        if (validation.isPass !== true) {
          return `${core} (${burden.label}): ${validation.reason || 'Reading is outside acceptable limits.'}`;
        }
      }
    }

    return null;
  };

  const handleApproveActiveTransformer = async () => {
    try {
      if (!activeTabId) return;
      const approvalError = getPTPretestApprovalError(reportsData[activeTabId] || {});
      if (approvalError) {
        toast.error(`Cannot approve. ${approvalError} Click Edit to correct the readings and retest.`);
        return;
      }
      if (!window.confirm("Are you sure you want to approve this unit and send it to PT Final Testing?")) return;
      
      await axios.put(`/pt-pretests/transformer/${activeTabId}/approve`, {}, { withCredentials: true });
      toast.success("Unit approved and sent to PT Final Testing!");
      if (!noTimer) await endTimer(); // Finalize cumulative timer for delay tracking
      
      if (onApproveSuccess) {
        setTimeout(() => onApproveSuccess(), 1500);
      } else {
        setTimeout(() => onBack(), 1500);
      }
    } catch (e: any) {
      console.error("Error approving transformer:", e);
      toast.error(e.response?.data?.message || "Failed to approve transformer.");
    }
  };

  const handleApprove = async () => {
    if (!order._id) {
      toast.error("Order ID needed for approval.");
      return;
    }

    for (const t of transformersData) {
      const approvalError = getPTPretestApprovalError(reportsData[t._id] || {});
      if (approvalError) {
        toast.error(`Cannot approve. ${approvalError} Click Edit to correct the readings and retest.`);
        return;
      }
    }

    try {
      setIsApproving(true);
      const response = await axios.put(
        `/pt-pretests/${order._id}/approve`,
        {},
        { withCredentials: true }
      );

      if (response.data.success) {
        toast.success(response.data.message || 'PT Pretesting approved successfully!');
        if (!noTimer) await endTimer(); // Finalize cumulative timer for delay tracking
        setTimeout(() => {
          if (onApproveSuccess) onApproveSuccess(); else onBack();
        }, 1000);
      }
    } catch (error: any) {
      console.error("Approval Error:", error);
      toast.error(error.response?.data?.message || "Failed to approve PT Pretesting.");
    } finally {
      setIsApproving(false);
    }
  };

  // derived state isolated per transformer for UI rendering logic
  const getTransformerValidations = (transformerId: string, reportDataLocal: any) => {
      const accValidations: any = {};
      let hasAccFails = false;
      const failsLog: any[] = [];
      const preTestValidations: Record<string, { val100: any, val25: any }> = {};

      activeCores.forEach(core => {
          const isProtection = core.startsWith('protection');
          const isPS = core.startsWith('ps');
          
          let currentCoreClass = coreClassesMap[core] || order.accuracyClass || '0.2';
          if (isProtection && !coreClassesMap[core]) currentCoreClass = '3P';
          if (isPS && !coreClassesMap[core]) currentCoreClass = 'PX';

          // Pre-test validations
          const rowDataPre = reportDataLocal.preTesting?.[core] || {};
          let val100, val25;
          if (isProtection) {
              val100 = validatePTProtectionUI(currentCoreClass, rowDataPre.ratioError100, rowDataPre.phaseError100, dbProtectionLimits);
              val25 = validatePTProtectionUI(currentCoreClass, rowDataPre.ratioError25, rowDataPre.phaseError25, dbProtectionLimits);
          } else {
              val100 = validatePTMeteringUI(currentCoreClass, rowDataPre.ratioError100, rowDataPre.phaseError100, dbMeteringLimits);
              val25 = validatePTMeteringUI(currentCoreClass, rowDataPre.ratioError25, rowDataPre.phaseError25, dbMeteringLimits);
          }
          preTestValidations[core] = { val100, val25 };

          if (val100.isPass === false || val25.isPass === false) {
              const reasons = [val100.reason, val25.reason].filter(Boolean);
              failsLog.push({ coreType: `PRE-TEST ${core.toUpperCase()}`, params: { reasons }, transformerId });
          }

          // Accuracy validations
          accValidations[core] = {};
          const percentages = isProtection ? ['100'] : ['120', '100', '80'];
          const accReasons: any[] = [];
          
          percentages.forEach(perc => {
              const rowData = reportDataLocal.accuracyTest?.[core]?.[perc] || {};
              const v100 = isProtection 
                   ? validatePTProtectionUI(currentCoreClass, rowData.ratioError100, rowData.phaseError100, dbProtectionLimits)
                   : validatePTMeteringUI(currentCoreClass, rowData.ratioError100, rowData.phaseError100, dbMeteringLimits);
              const v25 = isProtection 
                   ? validatePTProtectionUI(currentCoreClass, rowData.ratioError25, rowData.phaseError25, dbProtectionLimits)
                   : validatePTMeteringUI(currentCoreClass, rowData.ratioError25, rowData.phaseError25, dbMeteringLimits);
              
              accValidations[core][perc] = { val100: v100, val25: v25 };
              if (v100.isPass === false) accReasons.push(v100.reason);
              if (v25.isPass === false) accReasons.push(v25.reason);
              if (v100.isPass === false || v25.isPass === false) hasAccFails = true;
          });

          if (accReasons.filter(Boolean).length > 0) {
              failsLog.push({ coreType: `ACCURACY TEST - ${core.toUpperCase()}`, params: { reasons: accReasons.filter(Boolean) }, transformerId });
          }
      });

      const hasFail = failsLog.length > 0;

      return { preTestValidations, accValidations, hasFail, failsLog };
  };

  useEffect(() => {
     let globFails = false;
     let cFails: any[] = [];
     transformersData.forEach(t => {
         const v = getTransformerValidations(t._id, reportsData[t._id] || {});
         if (v.hasFail) globFails = true;
         cFails.push(...v.failsLog);
     });
     setHasAnyFailures(globFails);
     setFailingCoresInfo(cFails);
  }, [reportsData, transformersData, activeCores, order, dbMeteringLimits, dbProtectionLimits]);

  if (invalidConfig) {
    return (
        <ResponsiveReport editing={!isReadOnly}><Card className="p-8 text-center bg-red-50 border-red-200">
            <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
            <h3 className="text-red-800 text-lg mb-2">Invalid Configuration for PT Pretesting</h3>
            <p className="text-red-600 mb-6">
                No PT transformers found for this order, or the order is incorrectly configured.
            </p>
            <Button onClick={onBack} variant="outline" className="border-red-300 text-red-700 hover:bg-red-100">
                <ArrowLeft className="w-4 h-4 mr-2" />
                Go Back
            </Button>
        </Card></ResponsiveReport>
    );
  }

  if (loading || transformersData.length === 0) {
      return (
        <ResponsiveReport editing={!isReadOnly}><div className="max-w-4xl mx-auto space-y-6">
            <div className="flex items-center justify-between pt-4">
                <Button onClick={onBack} variant="outline" className="gap-2">
                    <ArrowLeft className="w-4 h-4" />
                    Back to Assigned Orders
                </Button>
            </div>
            <div className="p-8 text-center text-gray-500">Loading PT Pretesting layout...</div>
        </div></ResponsiveReport>
      );
  }

  const accuracyClassDisplay = (() => {
    const cores = order?.coreDetails || order?.coreConfigs || [];
    const fallback = order?.accuracyClass || '0.2';

    if (!Array.isArray(cores) || cores.length === 0) return fallback;

    const classStrings: string[] = [];

    const normalize = (v: unknown) => {
      if (v === null || v === undefined) return '';
      const s = String(v).trim();
      if (!s || s.toLowerCase() === 'n/a') return '';
      return s;
    };

    cores.forEach((core: any, idx: number) => {
      let coreClass = normalize(core?.accuracyClass);
      const typeLc = String(core?.coreType || '').toLowerCase();

      // Fallback for metering
      if (!coreClass && typeLc.includes('meter')) coreClass = normalize(fallback);
      
      if (coreClass) {
        classStrings.push(coreClass);
      }
    });

    if (classStrings.length === 0) return fallback;

    return classStrings.join(' / ');
  })();

  const ptRatioDisplay = (() => {
    const params = order?.parameters || {};
    const primaryV = order?.ratedPrimaryVoltage || params.ratedPrimaryVoltage;
    const secondaryV = order?.ratedSecondaryVoltage || params.ratedSecondaryVoltage;
    const coresCount = parseInt(order?.noOfCores || order?.numberOfCores || '1');

    if (!primaryV || !secondaryV) return order?.ratio?.[0] || 'N/A';

    const ratioParts = [primaryV];
    for (let i = 0; i < coresCount; i++) {
      ratioParts.push(secondaryV);
    }

    return ratioParts.join(' / ');
  })();

  const burdenDisplay = (() => {
    const b = order?.burden;
    if (Array.isArray(b)) return b.join(' / ');
    return b || 'N/A';
  })();

  const activeApprovalError = activeTabId ? getPTPretestApprovalError(reportsData[activeTabId] || {}) : null;
  const orderApprovalError = transformersData.reduce<string | null>(
    (err, t) => err || getPTPretestApprovalError(reportsData[t._id] || {}),
    null
  );

  return (
    <ResponsiveReport editing={!isReadOnly}>
<div className="test-report-toolbar no-print">
            <Button variant="outline" size="sm" onClick={onBack} className="gap-2">
                <ArrowLeft className="w-4 h-4" />
                Back
            </Button>
            <div className="flex gap-2">
                {isReadOnly && <Badge className="bg-green-100 text-green-700 mt-1 self-center">Completed</Badge>}
                
                {isReadOnly && (
                    <Button variant="outline" size="sm" onClick={() => setIsReadOnly(false)} className="gap-2">
                        <Edit3 className="w-4 h-4" /> Edit
                    </Button>
                )}

                 {!isReadOnly && (
                   <Button
                     onClick={handleSubmit}
                     disabled={saving}
                     className="gap-2 bg-green-600 hover:bg-green-700 text-white font-semibold"
                   >
                       <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save'}
                   </Button>
                 )}

                {isReadOnly && activeTabId && (noTimer || !(reportsData[activeTabId]?.approved === true || reportsData[activeTabId]?.approved === 'true')) && (
                    <Button 
                        variant="default" 
                        size="sm" 
                        onClick={handleApproveActiveTransformer}
                        disabled={Boolean(activeApprovalError)}
                        title={activeApprovalError || undefined}
                        className="gap-2 bg-purple-600 hover:bg-purple-700 text-white shadow-md transition-all hover:scale-105 disabled:opacity-50 disabled:hover:scale-100"
                    >
                        <CheckCircle className="w-4 h-4" /> Approve Unit
                    </Button>
                )}


                <Button variant="outline" size="sm" onClick={handlePrint} className="gap-2">
                    <Printer className="w-4 h-4" /> Print
                </Button>
            </div>
        </div>
<>
    <div className="max-w-4xl mx-auto space-y-6">
      {!isReadOnly && <div className="no-print"><MachineBridgeStatus {...machineBridge} onToggleAutoFill={machineBridge.setAutoFillEnabled} /></div>}
        {!noTimer && !isReadOnly && (
          <div className="no-print">
            <PTTimerBadge
              timeLeftMs={timeLeftMs}
              isOverdue={isOverdue}
              expectedMinutes={expectedMinutes}
              title="PT Pretesting"
            />
          </div>
        )}
        <style>{`
          @media print {
            @page {
              size: A4 portrait;
              margin: 0;
            }
          }
        `}</style>


        


        {transformersData.length > 1 && (
            <div className="flex flex-wrap gap-2 mb-6 no-print justify-center bg-gray-50 p-4 rounded-lg border border-gray-200 shadow-sm">
                <span className="text-gray-500 font-medium mr-4 self-center">Select Unit to Test:</span>
                {transformersData.map((t, idx) => (
                    <Button 
                        key={t._id} 
                        variant={activeTabId === t._id ? "default" : "outline"}
                        onClick={() => setActiveTabId(t._id)}
                        className={`font-semibold min-w-[100px] transition-all duration-200 ${activeTabId === t._id ? 'bg-[#003a70] text-white shadow-md' : 'text-gray-600 hover:bg-gray-100'}`}
                    >
                        Unit {idx + 1}
                    </Button>
                ))}
            </div>
        )}

        {/* INTERACTIVE REPORT FORMAT MULTI UNITS */}
        <div className="w-full overflow-x-auto bg-gray-50 py-4 flex justify-start md:justify-center no-print-scroll">
            <div className="print-container w-[210mm] min-w-[210mm] print:w-full print:min-w-0 print:max-w-full">
                {transformersData.map((transformer) => {
                    const reportData = reportsData[transformer._id] || {};
                    const vState = getTransformerValidations(transformer._id, reportData);
                    const { preTestValidations } = vState;
                    const isActive = activeTabId === transformer._id;
                    if (!isActive) return null;

                    return (
                        <PTPretestPrintableReport
                            key={transformer._id}
                            printRef={printRef}
                            order={order}
                            transformer={transformer}
                            reportData={reportData}
                            activeCores={activeCores}
                            user={user}
                            isReadOnly={isReadOnly}
                            preTestValidations={preTestValidations}
                            onChange={(core, field, val) => handleInputChange(transformer._id, 'preTesting', core, val, field)}
                            onTestedByChange={(val) => handleInputChange(transformer._id, '', 'testedBy', val)}
                        />
                    );
                })}
            </div>
        </div>

        {!isReadOnly && (
            <div className="no-print mt-6 flex justify-center pb-8">

            </div>
        )}

        {/* Failure Modal */}
        {showFailureModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
                <div className="bg-white p-6 rounded-lg shadow-xl w-[400px]">
                    <div className="flex items-center gap-2 text-red-600 mb-4">
                        <AlertTriangle className="w-6 h-6" />
                        <h2 className="text-xl font-bold">Log Failed Transformer</h2>
                    </div>
                    <p className="text-sm text-gray-600 mb-4">
                        You are about to log {failingCoresInfo.length} failing core(s). Please provide a reason for this failure.
                    </p>
                    <textarea 
                        className="w-full border border-gray-300 rounded p-2 text-sm min-h-[100px] mb-4 outline-none focus:ring-1 focus:ring-red-500"
                        placeholder="Enter failure reason and observations here..."
                        value={failureReason}
                        onChange={(e) => setFailureReason(e.target.value)}
                    />
                    <div className="flex justify-end gap-2">
                        <Button variant="outline" onClick={() => setShowFailureModal(false)}>Cancel</Button>
                        <Button variant="destructive" onClick={handleLogFailure}>Confirm & Log Failure</Button>
                    </div>
                </div>
            </div>
        )}
        {/* Approve Section (Screen Only) */}
        {isReadOnly && (order.status || '').toLowerCase() !== 'pt testing assigned' && !(order.status || '').toLowerCase().includes('pt testing') && (
          <Card className={`p-6 border-2 no-print mt-6 mb-6 ${orderApprovalError ? 'bg-amber-50 border-amber-300' : 'bg-gradient-to-r from-green-50 to-emerald-50 border-green-200'}`}>
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className={`font-bold mb-1 ${orderApprovalError ? 'text-amber-900' : 'text-green-900'}`}>Approve & Complete PT Pretesting</h3>
                <p className="text-sm text-gray-700">
                  {orderApprovalError
                    ? `Approval blocked: ${orderApprovalError} Click Edit to correct the readings and retest.`
                    : 'Click approve to finalize the PT Pretesting report and forward the order to the PT Final Testing section.'}
                </p>
              </div>
              <Button
                onClick={handleApprove}
                disabled={isApproving || Boolean(orderApprovalError)}
                title={orderApprovalError || undefined}
                className="bg-green-600 hover:bg-green-700 gap-2 text-white disabled:opacity-50"
                size="lg"
              >
                {isApproving ? <Loader2 className="w-5 h-5 animate-spin" /> : <CheckCircle className="w-5 h-5" />}
                {isApproving ? 'Approving...' : 'Approve & Complete'}
              </Button>
            </div>
          </Card>
        )}
    </div>

  </></ResponsiveReport> );
}

