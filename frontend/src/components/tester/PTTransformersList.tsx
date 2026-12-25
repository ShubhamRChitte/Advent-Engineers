import { formatDate } from '@/utils/formatDate';
import { formatVoltage } from '@/utils/formatVoltage';
import { validatePTMeteringUI, validatePTProtectionUI } from './PTPretestReport';
import { useState, useEffect } from 'react';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { ArrowLeft, PlayCircle, Loader2, CheckCircle } from 'lucide-react';
import axios from '@/utils/axiosConfig';

interface CoreConfig {
  coreNumber: number;
  coreType: string;
  coreId: string;
  accuracyClass?: string;
}

export interface Transformer {
  _id: string; 
  uniqueId: string; 
  name: string;
  rating: string;
  ratios: string[]; 
  cores: CoreConfig[];
  status: '' | 'in-progress' | 'completed' | 'approved';
  testHistory?: any;
  currentStage: string;
  voltageClass?: string;
}

interface Order {
  _id: string;
  jobId: string;
  clientName: string;
  quantity: number;
  transformerQuantity?: number;
  assignedDate: string;
  deadline: string;
  status: string;
  priority: string;
  assignedUnitIds?: string[];
  transformerName?: string;
  ratio?: string[];
  coreDetails?: any[];
  accuracyClass?: string;
  voltageRating?: string;
  nominalSystemVoltage?: string;
  createdAt?: string;
}

interface PTTransformersListProps {
  order: Order;
  onStartTest: (transformer: Transformer) => void;
  onBack: () => void;
  testStage?: 'pretest' | 'final';
}

export function PTTransformersList({ order, onStartTest, onBack, testStage = 'final' }: PTTransformersListProps) {
  const [transformers, setTransformers] = useState<Transformer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [heatingRecords, setHeatingRecords] = useState<any[]>([]);
  const [approvedTransformers, setApprovedTransformers] = useState<Transformer[]>([]);

  const historyKey = testStage === 'pretest' ? 'pt_pretest_test' : 'pt_test';

  const checkIfPTReportIsComplete = (
    transformer: any,
    isHeatingApproved: boolean,
    meteringLimits?: any,
    protectionLimits?: any
  ) => {
    const ptTest = transformer.testHistory?.[historyKey];

    // If no core test data at all, obviously not complete
    if (!ptTest) return false;

    // 1. Check Pre-Testing
    const preTesting = ptTest.preTesting || {};
    
    if (testStage === 'pretest') {
        if (!meteringLimits || !protectionLimits) return false;
        const cores = Array.isArray(order.coreDetails) && order.coreDetails.length > 0
          ? order.coreDetails
          : (Array.isArray(order.coreConfigs) ? order.coreConfigs : []);
        if (cores.length === 0) return false;

        let countMetering = 0;
        let countProtection = 0;
        let countPS = 0;
        const parseStrictNumeric = (value: unknown) => {
          if (value === null || value === undefined) return NaN;
          const trimmed = String(value).trim();
          if (!trimmed || trimmed.toUpperCase() === 'N/A') return NaN;
          const num = Number(trimmed);
          return Number.isFinite(num) ? num : NaN;
        };

        return cores.every((core: any) => {
          const type = typeof core === 'string' ? core : core?.coreType;
          const acc = typeof core === 'string' ? '' : core?.accuracyClass;
          const lower = String(type || '').toLowerCase();
          let coreId = '';
          let isProtection = false;
          let coreClass = acc || order.accuracyClass || '0.2';

          if (lower === 'metering') {
            countMetering++;
            coreId = countMetering > 1 ? `metering${countMetering}` : 'metering';
          } else if (lower === 'protection') {
            countProtection++;
            coreId = `protection${countProtection}`;
            isProtection = true;
            coreClass = acc || '3P';
          } else if (lower === 'ps') {
            countPS++;
            coreId = `ps${countPS}`;
            coreClass = acc || 'PX';
          } else {
            return false;
          }

          const row = preTesting[coreId];
          if (!row) return false;

          const r100 = row.ratioError100;
          const p100 = row.phaseError100;
          const r25 = row.ratioError25;
          const p25 = row.phaseError25;
          if (![r100, p100, r25, p25].every(v => Number.isFinite(parseStrictNumeric(v)))) {
            return false;
          }

          const v100 = isProtection
            ? validatePTProtectionUI(coreClass, r100, p100, protectionLimits)
            : validatePTMeteringUI(coreClass, r100, p100, meteringLimits);
          const v25 = isProtection
            ? validatePTProtectionUI(coreClass, r25, p25, protectionLimits)
            : validatePTMeteringUI(coreClass, r25, p25, meteringLimits);

          return v100.isPass === true && v25.isPass === true;
        });
    }

    // For Final Testing, check if pre-testing has at least one core filled
    const hasAnyPreTest = Object.keys(preTesting).length > 0;

    // 2. Check Final Testing (All checkpoints must be filled)
    const final = ptTest.finalTesting || {};
    const mandatoryFinalFields = [
      'leakage',
      'terminalMarking',
      'polarityTesting',
      'insulationResistance',
      'primaryToSecondary',
      'primaryToEarth',
      'secondaryToEarth',
      'hvSecondary', 
      'hvPrimary', 
      'inducedOverVoltage'
    ];
    
    // Check if fields exist and aren't just whitespace or 'N/A'
    const finalCompleted = mandatoryFinalFields.every(field => {
        const val = final[field];
        return val !== undefined && val !== null && val.toString().trim() !== '' && val.toString() !== 'N/A';
    });
    if (!finalCompleted) return false;

    // 3. Check Accuracy Test
    const accuracy = ptTest.accuracyTest || {};
    let accuracyCompleted = false;
    
    // Ensure every core has at least some accuracy data
    if (transformer.cores && transformer.cores.length > 0) {
       accuracyCompleted = transformer.cores.every((c: any) => {
           const coreData = accuracy[c.coreType] || accuracy[`${c.coreType} ${c.coreNumber}`] || accuracy[c.coreType === 'metering' ? 'metering' : `protection ${c.coreNumber}`] || accuracy[c.coreId] || accuracy['metering'];
           return coreData && Object.keys(coreData).length > 0;
       });
    } else {
       accuracyCompleted = Object.keys(accuracy).length > 0;
    }
    
    if (!accuracyCompleted) return false;

    // 4. Heating Status is no longer a blocker
    // if (!isHeatingApproved) return false;


    return true;
  };

  useEffect(() => {
    const fetchTransformersAndHeating = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const orderId = order._id;
        
        // Parallel fetch for transformers, heating records, and (for pretest) PT accuracy limits
        const [transformersRes, heatingRes, metRes, protRes] = await Promise.all([
          axios.get(`/transformers/order/${orderId}`, { withCredentials: true }),
          axios.get(`/heating-record/${orderId}/33KV_PT`, { withCredentials: true }).catch(err => {
             console.warn("No heating record found or error:", err);
             return { data: { success: false, data: { blocks: [] } } };
          }),
          testStage === 'pretest'
            ? axios.get(`/accuracy-limits/metering?transformerType=PT`, { withCredentials: true }).catch(() => ({ data: [] }))
            : Promise.resolve({ data: null }),
          testStage === 'pretest'
            ? axios.get(`/accuracy-limits/protection?transformerType=PT`, { withCredentials: true }).catch(() => ({ data: [] }))
            : Promise.resolve({ data: null })
        ]);

        let ptMeteringLimits: any = undefined;
        let ptProtectionLimits: any = undefined;
        if (testStage === 'pretest' && Array.isArray(metRes.data) && Array.isArray(protRes.data)) {
          ptMeteringLimits = {};
          metRes.data.forEach((item: any) => {
            if (item.limits && item.limits.length > 0) {
              ptMeteringLimits[item.accuracyClass] = {
                ratioLimit: item.limits[0].ratioLimit,
                phaseLimit: item.limits[0].phaseLimit
              };
            }
          });
          ptProtectionLimits = {};
          protRes.data.forEach((item: any) => {
            ptProtectionLimits[item.protectionClass] = {
              ratioLimit: item.maxCurrentError,
              phaseLimit: item.maxPhaseError
            };
          });
        }

        const dbTransformers = transformersRes.data;
        const blocks = (heatingRes.data?.data?.blocks || heatingRes.data?.blocks || []);
        setHeatingRecords(blocks);

        const mappedTransformers: Transformer[] = dbTransformers.map((t: any) => {
          // ... (keep previous core matching logic)
          let currentCoreNum = 1;
          const coresList: CoreConfig[] = [];

          if (Array.isArray(order.coreDetails) && order.coreDetails.length > 0) {
            order.coreDetails.forEach((coreGroup: any) => {
              const typeStr = (coreGroup.coreType || 'Metering').toLowerCase();
              let mappedType = 'metering';
              if (typeStr.includes('protection')) mappedType = 'protection';
              
              coresList.push({
                coreNumber: currentCoreNum++,
                coreType: mappedType,
                coreId: `Core-${currentCoreNum-1}`,
                accuracyClass: coreGroup.accuracyClass || order.accuracyClass || '0.5'
              });
            });
          } else {
             coresList.push({ coreNumber: 1, coreType: 'metering', coreId: '' });
          }

          const hasPtTest = !!(t.testHistory && t.testHistory[historyKey] && Object.keys(t.testHistory[historyKey]).length > 0);
          
          const getTrailingNum = (str: string) => {
            const match = str?.toString().match(/(\d+)$/);
            return match ? parseInt(match[1] || '0', 10) : null;
          };
          const tNum = getTrailingNum(t.uniqueId);
          const tSuffix = t.uniqueId?.slice(-3);

          const hasHeating = blocks.some((b: any) => {
              if (!b.serialNumber) return false;
              const bSerial = b.serialNumber.toString();
              if (bSerial === t.uniqueId) return true;
              if (t.uniqueId && t.uniqueId.includes(bSerial)) return true;
              if (bSerial.includes(t.uniqueId)) return true;
              const bNum = getTrailingNum(bSerial);
              if (tNum !== null && bNum !== null && tNum === bNum) return true;
              if (tSuffix && bSerial.includes(tSuffix)) return true;
              if (tSuffix && tSuffix.includes(bSerial)) return true;
              return false;
          });

          const isApproved = t.testHistory?.[historyKey]?.approved === true || t.testHistory?.[historyKey]?.approved === "true";
          const isHeatingApproved = t.isHeatingApproved === true || t.isHeatingApproved === "true" || t.testHistory?.heating_test?.status === "Approved";
          
          let currentStatus: '' | 'in-progress' | 'completed' | 'approved' = '';
          if (isApproved) {
            currentStatus = 'approved';
          } else if (hasPtTest || isHeatingApproved) {
            const isComplete = checkIfPTReportIsComplete({ ...t, cores: coresList }, isHeatingApproved, ptMeteringLimits, ptProtectionLimits);
            currentStatus = isComplete ? 'completed' : 'in-progress';
          }

          return {
            _id: t._id,
            uniqueId: t.uniqueId,
            name: order.transformerName || 'PT Transformer',
            cores: coresList,
            status: currentStatus,
            hasPtTest,
            testHistory: t.testHistory,
            currentStage: t.currentStage,
            voltageClass: (order.voltageRating || order.nominalSystemVoltage) 
              ? `${formatVoltage(order.voltageRating || order.nominalSystemVoltage)}`
              : 'N/A'
          };
        });

        // Filter: ONLY show transformers that are NOT yet approved for this stage in Pre-testing,
        // unless the order is already completed/approved.
        const isOrderCompleted = testStage === 'pretest'
          ? (order.status || '').toLowerCase().includes('pt testing assigned') || (order.status || '').toLowerCase().includes('pt testing')
          : (order.status || '').toLowerCase().includes('pt testing completed') || (order.status || '').toLowerCase() === 'completed';

        // Filter by stage: 
        // Pretest stage shows pt_pretest/pt_pretest_failed.
        // Final stage shows pt/pt_failed.
        const stageFiltered = mappedTransformers.filter((t: any) => {
          if (testStage === 'pretest') {
            if (isOrderCompleted) {
              return true;
            }
            return t.currentStage === 'pt_pretest' || t.currentStage === 'pt_pretest_failed';
          } else {
            const isFinalCompleted = (order.status || '').toLowerCase().includes('pt testing completed') || (order.status || '').toLowerCase() === 'completed';
            if (isFinalCompleted) {
              return true;
            }
            return t.currentStage === 'pt' || t.currentStage === 'pt_failed';
          }
        });

        const activeUnitsOnly = !isOrderCompleted
          ? stageFiltered.filter(t => t.status !== 'approved')
          : stageFiltered;

        const approvedUnitsOnly = !isOrderCompleted
          ? stageFiltered.filter(t => t.status === 'approved')
          : [];

        const filteredActive = (!order.assignedUnitIds || order.assignedUnitIds.length === 0)
          ? activeUnitsOnly
          : activeUnitsOnly.filter(t => order.assignedUnitIds?.some(assignedId =>
            assignedId === t.uniqueId || assignedId.includes(t.uniqueId)
          ));

        const filteredApproved = (!order.assignedUnitIds || order.assignedUnitIds.length === 0)
          ? approvedUnitsOnly
          : approvedUnitsOnly.filter(t => order.assignedUnitIds?.some(assignedId =>
            assignedId === t.uniqueId || assignedId.includes(t.uniqueId)
          ));

        setTransformers(filteredActive);
        setApprovedTransformers(filteredApproved);
      } catch (err: any) {
        console.error("Error fetching transformers:", err);
        const detail = err.response?.data?.message || err.response?.data?.error || err.message || "";
        setError(`Failed to load transformers: ${detail}`);
      } finally {
        setIsLoading(false);
      }
    };

    if (order && order._id) fetchTransformersAndHeating();
  }, [order]);

  const getStatusColor = (status: string) => {
    switch (status) {
      case '': return 'bg-blue-100 text-blue-700';
      case 'in-progress': return 'bg-yellow-100 text-yellow-700';
      case 'completed': return 'bg-green-100 text-green-700';
      case 'approved': return 'bg-purple-100 text-purple-700';
      default: return 'bg-gray-100 text-gray-700';
    }
  };

  const handleApproveTransformer = async (transformer: Transformer) => {
    try {
      if (!window.confirm(`Are you sure you want to approve Transformer ${transformer.uniqueId}?`)) return;
      const apiBasePath = testStage === 'pretest' ? 'pt-pretests' : 'pt-tests';
      await axios.put(`/${apiBasePath}/transformer/${transformer._id}/approve`, {}, { withCredentials: true });
      alert("Transformer approved successfully!");
      // Update local state to reflect approval
      setTransformers(prev => prev.filter(t => t._id !== transformer._id));
      setApprovedTransformers(prev => [...prev, { ...transformer, status: 'approved' }]);
    } catch (e: any) {
      console.error("Error approving transformer:", e);
      alert(e.response?.data?.message || "Failed to approve transformer.");
    }
  };

  const allTestsCompleted = transformers.length > 0 && transformers.every(t => t.status === 'completed' || t.status === 'approved');

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between no-print">
        <div className="flex items-center gap-4 w-full">
          <Button variant="outline" size="sm" onClick={onBack} className="gap-2 shrink-0">
            <ArrowLeft className="w-4 h-4" />
            Back to Orders
          </Button>
          <div className="flex-1">
            <h2 className="text-xl font-bold flex items-center gap-2">
              Transformers for {order.jobId}
              <span className="text-xs font-normal text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">
                H: {heatingRecords.length}
              </span>
            </h2>
            <p className="text-gray-500 mt-1">Select a PT unit to begin testing</p>
          </div>
        </div>
        
        {/*
        <Button onClick={printAllReports} className="bg-slate-800 text-white hover:bg-slate-900 gap-2">
            <Printer className="w-4 h-4" /> Print All Completed
        </Button>
        */}
      </div>

      <Card className="p-4 bg-gray-50 border-gray-200">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <p className="text-sm text-gray-500">Job ID</p>
            <p className="font-medium mt-1">{order.jobId}</p>
          </div>
          <div>
            <p className="text-sm text-gray-500">Client</p>
            <p className="font-medium mt-1">{order.clientName}</p>
          </div>
          <div>
            <p className="text-sm text-gray-500">Total Transformers</p>
            <p className="font-medium mt-1">
              {order.assignedUnitIds ? (
                <span className="text-blue-600">Assigned: {order.assignedUnitIds.length}</span>
              ) : (
                <span>{order.quantity || order.transformerQuantity}</span>
              )}
            </p>
          </div>
          <div>
            <p className="text-sm text-gray-500 font-semibold italic">Order Date</p>
            <p className="font-medium mt-1">
              {order.createdAt && !isNaN(new Date(order.createdAt).getTime()) 
                ? formatDate(new Date(order.createdAt))
                : (order.assignedDate && !isNaN(new Date(order.assignedDate).getTime()) 
                    ? formatDate(new Date(order.assignedDate))
                    : (order.deadline && !isNaN(new Date(order.deadline).getTime())
                        ? formatDate(new Date(order.deadline))
                        : 'N/A'))}
            </p>
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="p-8 flex justify-center items-center">
            <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
            <span className="ml-2 text-gray-600">Loading PT units...</span>
          </div>
        ) : error ? (
          <div className="p-8 text-center text-red-600">
            {error}
            <Button variant="link" onClick={() => window.location.reload()}>Retry</Button>
          </div>
        ) : transformers.length === 0 ? (
          <div className="p-8 text-center text-gray-500">
            No transformers found for this order.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="p-4 text-sm font-semibold text-gray-600">Transformer Name</th>
                  <th className="p-4 text-sm font-semibold text-gray-600">Unique ID</th>
                  <th className="p-4 text-sm font-semibold text-gray-600">Voltage Class</th>
                  <th className="p-4 text-sm font-semibold text-gray-600">Cores</th>
                  <th className="p-4 text-sm font-semibold text-gray-600">Status</th>
                  <th className="p-4 text-sm font-semibold text-gray-600 text-center">Action</th>
                </tr>
              </thead>
              <tbody>
                {transformers.map((transformer) => (
                  <tr key={transformer._id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                    <td className="p-4 font-medium">{transformer.name}</td>
                    <td className="p-4">{transformer.uniqueId}</td>
                    <td className="p-4">{transformer.voltageClass}</td>
                    <td className="p-4">
                      <div className="flex flex-wrap gap-1">
                        {transformer.cores.map((core) => (
                          <Badge key={core.coreNumber} variant="outline" className="bg-gray-50 text-xs">
                            {core.coreType === 'metering' ? 'M' : 'P'} - {core.accuracyClass}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="p-4">
                      <Badge className={getStatusColor(transformer.status)}>
                        {transformer.status === '' ? '' : 
                         transformer.status === 'in-progress' ? 'In Progress' : 
                         transformer.status === 'completed' ? 'Completed' : 'Approved'}
                      </Badge>
                    </td>
                    <td className="p-4 text-center">
                      <div className="flex items-center gap-2 justify-center">
                        <Button
                          size="sm"
                          onClick={() => onStartTest(transformer)}
                          className={(transformer.status === 'completed' || transformer.status === 'approved') ? "bg-green-600 hover:bg-green-700 text-white" : "bg-[#003a70] hover:bg-[#002850] text-white"}
                        >
                          {transformer.status === 'completed' || transformer.status === 'approved' ? (
                            <>
                              <CheckCircle className="w-4 h-4 mr-2" /> View Report
                            </>
                          ) : transformer.status === 'in-progress' ? (
                            <>
                              <PlayCircle className="w-4 h-4 mr-2" /> Continue Test
                            </>
                          ) : (
                            <>
                              <PlayCircle className="w-4 h-4 mr-2" /> Start Test
                            </>
                          )}
                        </Button>
                        
                        {transformer.status === 'completed' && (
                          <Button
                            size="sm"
                            onClick={() => handleApproveTransformer(transformer)}
                            className="bg-purple-600 hover:bg-purple-700 text-white whitespace-nowrap shadow-md transition-all hover:scale-105"
                          >
                            <CheckCircle className="w-4 h-4 mr-2" />
                            Approve Unit
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {approvedTransformers.length > 0 && (
        <Card className="overflow-hidden mt-6 border border-green-200">
          <div className="bg-green-50 border-b border-green-100 p-4">
            <h3 className="font-bold text-green-800 text-lg">Completed / Approved Units</h3>
            <p className="text-sm text-green-600">These units have been approved and moved to the next stage.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="p-4 text-sm font-semibold text-gray-600">Transformer Name</th>
                  <th className="p-4 text-sm font-semibold text-gray-600">Unique ID</th>
                  <th className="p-4 text-sm font-semibold text-gray-600">Voltage Class</th>
                  <th className="p-4 text-sm font-semibold text-gray-600">Cores</th>
                  <th className="p-4 text-sm font-semibold text-gray-600">Status</th>
                  <th className="p-4 text-sm font-semibold text-gray-600 text-center">Action</th>
                </tr>
              </thead>
              <tbody>
                {approvedTransformers.map((transformer) => (
                  <tr key={transformer._id} className="border-b border-gray-100 bg-green-50/20 hover:bg-green-50/40 transition-colors">
                    <td className="p-4 font-medium">{transformer.name}</td>
                    <td className="p-4">{transformer.uniqueId}</td>
                    <td className="p-4">{transformer.voltageClass}</td>
                    <td className="p-4">
                      <div className="flex flex-wrap gap-1">
                        {transformer.cores.map((core) => (
                          <Badge key={core.coreNumber} variant="outline" className="bg-gray-50 text-xs">
                            {core.coreType === 'metering' ? 'M' : 'P'} - {core.accuracyClass}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="p-4">
                      <Badge className={getStatusColor(transformer.status)}>
                        Approved
                      </Badge>
                    </td>
                    <td className="p-4 text-center">
                      <div className="flex items-center gap-2 justify-center">
                        <Button
                          size="sm"
                          onClick={() => onStartTest(transformer)}
                          className="bg-green-600 hover:bg-green-700 text-white"
                        >
                          <CheckCircle className="w-4 h-4 mr-2" /> View Report
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
