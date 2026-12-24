import { useRouteState } from '../../utils/useRouteState';
import './OrderDetailView.css';
import {orderCoreClassInfo} from '../../utils/orderCoreClassInfo';
import { formatVoltage } from '@/utils/formatVoltage';
import { useState, useEffect } from 'react';
import axios from '@/utils/axiosConfig';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  ArrowLeft,
  Search,
  FileText,
  Download,
  Calendar,
  User,
  Package,
  CheckCircle2,
  Clock,
  XCircle,
  AlertCircle,
} from 'lucide-react';


type TestStatus = 'Complete' | 'Pending' | 'In Progress' | 'Rejected' | 'Admin Review';

interface TransformerUnit {
  id: string;
  transformerId: string;
  coreTestStatus: TestStatus;
  secondaryTestStatus: TestStatus;
  primaryTestStatus: TestStatus;
  heatingStatus: TestStatus;
  finalTestStatus: TestStatus;
  ptTestStatus?: TestStatus;
  reportStatus: 'Open' | 'In Progress' | 'Pending' | 'Complete';
}

interface Order {
  id: string;      // Frontend internal ID
  _id: string;     // Backend MongoDB ID
  orderId: string;
  clientName: string;
  clientContactNo?: string;
  transformerName: string;
  transformerType: string;
  quantity: number;
  orderDate: string;
  status: string;
  
  completionStages?: {core?: boolean};
  reportData?: Array<{tableData?: unknown[]}>;

  // Technical Specs
  noOfCores?: number;
  coreDetails?: Array<{
    coreType: string;
    accuracyClass: string;
    vendorNo: string;
    secondaryCurrent: string;
  }>;
  primaryCurrents?: string[];
  nominalSystemVoltage?: number;
  burden?: number;
  stc?: string;
  voltageRating?: string;
  ratedPrimaryVoltage?: string;
  ratedSecondaryVoltage?: string;
  indoorOutdoor?: string;
  insulationType?: string;
  tankType?: string;
  isStandard?: string;
  images?: Array<{ url: string; public_id: string }>;
  coreVendors?: {
    metering?: Array<{ serialNo: number; name: string }>;
    protection?: Array<{ serialNo: number; name: string }>;
    ps?: Array<{ serialNo: number; name: string }>;
  };
}

interface OrderDetailViewProps {
  order: Order;
  onBack: () => void;
}

export function OrderDetailView({ order, onBack }: OrderDetailViewProps) {
  const [searchQuery, setSearchQuery] = useRouteState("unit-search", "", {replace:true});
  const isPT = order.transformerType === 'PT';

  // Generate transformer units based on quantity
  const [transformerUnits, setTransformerUnits] = useState<TransformerUnit[]>([]);
  const [rawTransformers, setRawTransformers] = useState<any[]>([]);

  useEffect(() => {
    const fetchTransformers = async () => {
      try {
        const response = await axios.get(`/transformers/order/${order.id}`, {
          withCredentials: true
        });

        // Define the progression of stages
        const stageOrder = ['core', 'secondary', 'primary', 'heating', 'final', 'completed', 'shipped'];

        const getStatusForStage = (targetStage: string, currentStage: string, historyStatus?: string, t?: any) => {
          // 1. Explicit History Check
          if (historyStatus === 'Rejected' || historyStatus === 'Fail') return 'Rejected';
          if (historyStatus === 'Completed' || historyStatus === 'Pass') return 'Complete';

          if (targetStage === 'secondary' && t) {
            const secTest = t.testHistory?.secondary_test || {};
            const primTest = t.testHistory?.primary_test || {};
            const hasAssignedCoreInPrimary =
              !!secTest.meteringCoreId || !!secTest.psCoreId || !!secTest.protectionCoreId ||
              !!primTest.meteringCoreId || !!primTest.psCoreId || !!primTest.protectionCoreId ||
              (primTest.metering_results && primTest.metering_results.length > 0) ||
              (primTest.ps_results && primTest.ps_results.length > 0) ||
              (primTest.protection_results && primTest.protection_results.length > 0) ||
              (secTest.metering_results && secTest.metering_results.length > 0) ||
              (secTest.ps_results && secTest.ps_results.length > 0) ||
              (secTest.protection_results && secTest.protection_results.length > 0);

            if (hasAssignedCoreInPrimary) {
              return 'Complete';
            }
          }

          // Handle admin_review specially
          if (currentStage === 'admin_review' && t?.adminReviewDetails) {
            if (t.adminReviewDetails.failedStage === targetStage) return 'Admin Review';
            const targetIndex = stageOrder.indexOf(targetStage);
            const returnIndex = stageOrder.indexOf(t.adminReviewDetails.returnTargetStage);
            if (targetIndex < returnIndex) return 'Complete';
            return 'Pending';
          }

          // 2. Stage Progression Check
          const targetIndex = stageOrder.indexOf(targetStage);
          const currentIndex = stageOrder.indexOf(currentStage);

          if (targetIndex === -1 || currentIndex === -1) return 'Pending'; // Safety fallback

          if (currentIndex > targetIndex) {
            return 'Complete'; // If we are passed this stage, it's done
          }
          if (currentIndex === targetIndex) {
            // If history says Pending/Empty but we are IN this stage, it's In Progress
            // (Unless history explicitly says otherwise, which we checked above)
            return 'In Progress';
          }

          return 'Pending'; // Not reached yet
        };

        const mappedUnits: TransformerUnit[] = response.data.map((t: any) => {
          // Heating Logic
          const hasHeating = (t.processHistory?.heatingRecord?.length > 0) || (t.processHistory?.ptHeatingRecord?.length > 0);
          const isHeatingApproved = t.isHeatingApproved === true || t.isHeatingApproved === "true" || t.testHistory?.heating_test?.status === "Approved";
          const isPtApproved = t.testHistory?.pt_test?.approved === true || t.testHistory?.pt_test?.approved === "true";
          
          const coreTestStatus = getStatusForStage('core', t.currentStage, t.testHistory?.core_test?.status, t);
          const secondaryTestStatus = getStatusForStage('secondary', t.currentStage, t.testHistory?.secondary_test?.status, t);
          const primaryTestStatus = getStatusForStage('primary', t.currentStage, t.testHistory?.primary_test?.status, t);
          const heatingStatus = isHeatingApproved ? 'Complete' : (hasHeating ? 'In Progress' : 'Pending');
          const finalTestStatus = getStatusForStage('final', t.currentStage, t.testHistory?.final_test?.status, t);
          
          // For PT, Status is 'Complete' only if Approved
          const ptTestStatus = isPtApproved ? 'Complete' : (Object.keys(t.testHistory?.pt_test || {}).length > 0 ? 'In Progress' : 'Pending');

          const allTestsDone = isPT 
            ? (isPtApproved && isHeatingApproved)
            : (coreTestStatus === 'Complete' && 
               secondaryTestStatus === 'Complete' && 
               primaryTestStatus === 'Complete' && 
               heatingStatus === 'Complete' && 
               finalTestStatus === 'Complete');

          return {
            id: t._id,
            transformerId: t.uniqueId || `TR-${t.jobId || 'UNKNOWN'}-${String(t.internalCoreNo || '').split('-').pop() || '???'}`,
            coreTestStatus,
            secondaryTestStatus,
            primaryTestStatus,
            heatingStatus: heatingStatus as any,
            finalTestStatus,
            ptTestStatus,
            reportStatus: allTestsDone ? 'Complete' : 'Pending'
          };
        });

        setRawTransformers(response.data);
        setTransformerUnits(mappedUnits);
      } catch (error) {
        console.error("Error fetching transformers:", error);
      }
    };

    if (order.id) {
      fetchTransformers();
    }
  }, [order.id]);

  const filteredUnits = transformerUnits
    .filter(unit => unit.transformerId.toLowerCase().includes(searchQuery.toLowerCase()))
    .sort((a, b) => a.transformerId.localeCompare(b.transformerId, undefined, { numeric: true, sensitivity: 'base' }));

  const getStatusColor = (status: string) => 'order-unit-status order-unit-status--' + (status === 'Complete' || status === 'Open' ? 'complete' : status === 'In Progress' ? 'progress' : status === 'Rejected' || status === 'Admin Review' ? 'review' : 'pending');

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'Complete':
        return <CheckCircle2 className="w-3 h-3" />;
      case 'Pending':
        return <Clock className="w-3 h-3" />;
      case 'In Progress':
        return <AlertCircle className="w-3 h-3" />;
      case 'Rejected':
        return <XCircle className="w-3 h-3" />;
      case 'Admin Review':
        return <AlertCircle className="w-3 h-3 text-red-700" />;
      default:
        return <Clock className="w-3 h-3" />;
    }
  };

  const isAllTestsComplete = (unit: TransformerUnit) => {
    if (isPT) return unit.ptTestStatus === 'Complete';
    return (
      unit.coreTestStatus === 'Complete' &&
      unit.secondaryTestStatus === 'Complete' &&
      unit.primaryTestStatus === 'Complete' &&
      unit.finalTestStatus === 'Complete'
    );
  };

  const handleViewReport = (transformerId: string, testType: string) => {
    const transformer = rawTransformers.find(t =>
      t.uniqueId === transformerId ||
      `TR-${t.jobId || 'UNKNOWN'}-${String(t.internalCoreNo || '').split('-').pop() || '???'}` === transformerId
    );

    if (transformer) {
      let type = 'core';
      if (testType.includes('Core')) type = 'core';
      else if (testType.includes('Secondary')) type = 'secondary';
      else if (testType.includes('Primary')) type = 'primary';
      else if (testType.includes('Heating')) type = 'heating';
      else if (testType.includes('Final')) type = 'final';
      else if (testType.includes('PT')) type = 'pt';

      const id = transformer._id || transformer.id;
      // Explicitly persist the order context right before leaving so Back button restores here
      sessionStorage.setItem('admin_selectedOrderId', order._id || order.id);
      localStorage.setItem('admin_activeView', 'view-orders');
      localStorage.setItem('system_admin_activeView', 'view-orders');
      const from = encodeURIComponent(window.location.href);
      window.location.href = `/admin/report/${id}?type=${type}&from=${from}`;
    }
  };

  const handleDownloadFullReport = (transformerId: string) => {
    const transformer = rawTransformers.find(t =>
      t.uniqueId === transformerId ||
      `TR-${t.jobId || 'UNKNOWN'}-${String(t.internalCoreNo || '').split('-').pop() || '???'}` === transformerId
    );

    if (transformer) {
      const id = transformer._id || transformer.id;
      // Explicitly persist the order context right before leaving
      sessionStorage.setItem('admin_selectedOrderId', order._id || order.id);
      localStorage.setItem('admin_activeView', 'view-orders');
      localStorage.setItem('system_admin_activeView', 'view-orders');
      const from = encodeURIComponent(window.location.href);
      window.location.href = `/admin/report/${id}?type=all&from=${from}`;
    }
  };

  const completedCount = transformerUnits.filter(isAllTestsComplete).length;

  // Calculate testing states
  const getTestingStateStats = () => {
    let coreComplete = 0;
    let secondaryComplete = 0;
    let primaryComplete = 0;
    let heatingComplete = 0;
    let finalComplete = 0;
    let ptComplete = 0;

    transformerUnits.forEach(unit => {
      if (unit.coreTestStatus === 'Complete') coreComplete++;
      if (unit.secondaryTestStatus === 'Complete') secondaryComplete++;
      if (unit.primaryTestStatus === 'Complete') primaryComplete++;
      if (unit.heatingStatus === 'Complete') heatingComplete++;
      if (unit.finalTestStatus === 'Complete') finalComplete++;
      if (unit.ptTestStatus === 'Complete') ptComplete++;
    });

    return {
      coreComplete,
      secondaryComplete,
      primaryComplete,
      heatingComplete,
      finalComplete,
      ptComplete,
    };
  };

  const testingStats = getTestingStateStats();
  const coreComplete = order.completionStages?.core === true || (transformerUnits.length > 0 && transformerUnits.every(unit => unit.coreTestStatus === 'Complete'));
  const hasCoreReport = coreComplete || !!order.reportData?.some(group => group.tableData?.length);
  const statuses = (unit: TransformerUnit) => isPT ? [unit.ptTestStatus] : [unit.coreTestStatus, unit.secondaryTestStatus, unit.primaryTestStatus, unit.finalTestStatus];
  const rejectedCount = transformerUnits.filter(unit => statuses(unit).some(status => status === 'Rejected' || status === 'Admin Review')).length;
  const inProgressCount = transformerUnits.filter(unit => !isAllTestsComplete(unit) && !statuses(unit).some(status => status === 'Rejected' || status === 'Admin Review') && statuses(unit).some(status => status === 'In Progress' || status === 'Complete')).length;
  const progressStages = isPT ? [{label: 'PT Final Testing', complete: testingStats.ptComplete}] : [
    {label: 'Core Testing', complete: coreComplete ? order.quantity : testingStats.coreComplete},
    {label: 'After Secondary Testing', complete: testingStats.secondaryComplete},
    {label: 'After Primary Testing', complete: testingStats.primaryComplete},
    {label: 'CT Final Test', complete: testingStats.finalComplete},
  ];

  const handleViewCoreReport = () => {
    sessionStorage.setItem('admin_selectedOrderId', order._id || order.id);
    localStorage.setItem('admin_activeView', 'view-orders');
    localStorage.setItem('system_admin_activeView', 'view-orders');
    const from = encodeURIComponent(window.location.href);
    window.location.href = '/admin/report/' + encodeURIComponent(order.orderId) + '?type=core&scope=order&from=' + from;
  };




  return (
    <div className="order-detail-view space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="outline" size="sm" onClick={onBack} className="gap-2">
          <ArrowLeft className="w-4 h-4" />
          Back to Orders
        </Button>
      </div>

      {/* ADVENT ENGINEERS Header */}
      <Card className="p-6">
        <div className="text-center border-b-2 border-gray-300 pb-4 mb-6">
          <h1 className="text-red-600 text-3xl">ADVENT ENGINEERS</h1>
        </div>

        {/* Order Information */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
          <div className="space-y-3">
            <div className="flex items-start gap-2">
              <User className="w-5 h-5 text-gray-400 mt-0.5" />
              <div>
                <p className="text-sm text-gray-500">Client</p>
                <p className="font-medium text-lg">{order.clientName}</p>
              </div>
            </div>
            <div>
              <p className="text-sm text-gray-500">Order ID</p>
              <p className="font-medium font-mono">{order.orderId}</p>
            </div>
            {order.clientContactNo && (
              <div>
                <p className="text-sm text-gray-500">Contact</p>
                <p className="font-medium">{order.clientContactNo}</p>
              </div>
            )}
            <div className="flex items-start gap-2">
              <Calendar className="w-5 h-5 text-gray-400 mt-0.5" />
              <div>
                <p className="text-sm text-gray-500">Date</p>
                <p className="font-medium">{order.orderDate}</p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <p className="text-sm text-gray-500">Type</p>
              <p className="font-medium text-lg">{order.transformerType}</p>
            </div>
            <div className="flex items-start gap-2">
              <Package className="w-5 h-5 text-gray-400 mt-0.5" />
              <div>
                <p className="text-sm text-gray-500">Quantity</p>
                <p className="font-medium text-lg">{order.quantity}</p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <p className="text-sm text-gray-600 mb-1">Completion Status</p>
              <p className="text-2xl font-bold text-blue-600">
                {completedCount}/{order.quantity}
              </p>
              <p className="text-sm text-gray-600 mt-1">Units Completed</p>
            </div>
          </div>
        </div>

        {/* Technical Specifications Section */}
        <div className="mt-8 pt-6 border-t border-gray-200">
          <h3 className="text-lg font-bold mb-4 flex items-center gap-2">
            <FileText className="w-5 h-5 text-blue-600" />
            Technical Specifications
          </h3>
          
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {/* Common Specs */}
            <div className="space-y-4">
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">Standard</p>
                <p className="font-medium">{order.isStandard || 'N/A'}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">Installation</p>
                <p className="font-medium">{order.indoorOutdoor || 'N/A'}</p>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">Insulation</p>
                <p className="font-medium">{order.insulationType || 'N/A'}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">Tank Type</p>
                <p className="font-medium">{order.tankType || 'N/A'}</p>
              </div>
            </div>

            {/* CT Specific */}
            {!isPT && (
              <>
                <div className="space-y-4">
                  <div>
                    <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">Primary Currents</p>
                    <p className="font-medium">{order.primaryCurrents?.join(', ') || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">STC</p>
                    <p className="font-medium">{order.stc || 'N/A'}</p>
                  </div>
                </div>
                <div className="space-y-4">
                  <div>
                    <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">System Voltage</p>
                    <p className="font-medium">{(order.voltageRating || order.nominalSystemVoltage) ? `${formatVoltage(order.voltageRating || order.nominalSystemVoltage)}` : 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">Total Burden</p>
                    <p className="font-medium">{order.burden ? `${order.burden}VA` : 'N/A'}</p>
                  </div>
                </div>
              </>
            )}

            {/* PT Specific */}
            {isPT && (
              <>
                <div className="space-y-4">
                  <div>
                    <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">Primary Voltage</p>
                    <p className="font-medium">{order.ratedPrimaryVoltage || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">Secondary Voltage</p>
                    <p className="font-medium">{order.ratedSecondaryVoltage || 'N/A'}</p>
                  </div>
                </div>
                <div className="space-y-4">
                  <div>
                    <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">Nominal Voltage</p>
                    <p className="font-medium">{order.voltageRating || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold">Burden</p>
                    <p className="font-medium">{order.burden ? `${order.burden}VA` : 'N/A'}</p>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Core Configuration Details */}
          {order.coreDetails && order.coreDetails.length > 0 && (
            <div className="mt-8">
              <h4 className="text-sm font-bold text-gray-700 mb-3">Core Configurations ({order.noOfCores} Cores)</h4>
              <div className="bg-gray-50 rounded-lg overflow-hidden border border-gray-200">
                <table className="w-full text-sm text-left">
                  <thead className="bg-gray-100 border-b border-gray-200">
                    <tr>
                      <th className="px-4 py-2 font-semibold text-gray-600">Core #</th>
                      <th className="px-4 py-2 font-semibold text-gray-600">Type</th>
                      <th className="px-4 py-2 font-semibold text-gray-600">Accuracy Class</th>
                      {!isPT && <th className="px-4 py-2 font-semibold text-gray-600">Secondary Current</th>}
                      {!isPT && <th className="px-4 py-2 font-semibold text-gray-600">Vendor No</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {order.coreDetails.map((core, idx) => {
                      const classInfo = orderCoreClassInfo(order.coreDetails || [], idx, rawTransformers);
                      return (
                      <tr key={idx} className="border-b border-gray-200 last:border-0 hover:bg-gray-100/50">
                        <td className="px-4 py-2 font-medium">Core {idx + 1}</td>
                        <td className="px-4 py-2 text-blue-700 font-medium capitalize">{core.coreType}</td>
                        <td className="px-4 py-2 font-mono">
                          {classInfo.requiredClass || 'Not specified'}
                          {!classInfo.requiredClass && classInfo.testedClasses.length > 0 && <span className="order-tested-class">Tested as {classInfo.testedClasses.join(', ')}; order class not recorded</span>}
                        </td>
                        {!isPT && <td className="px-4 py-2">{core.secondaryCurrent ? `${core.secondaryCurrent}A` : 'N/A'}</td>}
                        {!isPT && (
                          <td className="px-4 py-2 text-gray-500">
                            {(() => {
                              const coreType = core.coreType.toLowerCase();
                              // Count how many cores of this type appeared before this one to find its serialNo in coreVendors
                              const typeIndex = order.coreDetails?.slice(0, idx).filter(c => c.coreType.toLowerCase() === coreType).length || 0;
                              
                              const coreTypeKey = coreType as keyof NonNullable<Order['coreVendors']>;
                              const vendorList = order.coreVendors?.[coreTypeKey];
                              const vendorEntry = vendorList?.find(v => v.serialNo === typeIndex + 1);
                              return vendorEntry ? vendorEntry.name : (core.vendorNo || 'N/A');
                            })()}
                          </td>
                        )}
                      </tr>
                    );})}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Search and Actions */}
        <div className="flex items-center justify-between gap-4 mt-8">
          <div className="flex-1 relative max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <Input
              placeholder="By Transformer Id"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>
        </div>
      </Card>

      {!isPT && <section className="order-core-report" aria-label="Order Core Testing report">
        <div className="order-core-description">
          <span className="order-core-icon"><FileText aria-hidden="true" /></span>
          <div><h3>Core Testing</h3><p>One shared report for all {order.quantity} transformers in this order.</p></div>
        </div>
        <div className="order-core-actions"><span className={getStatusColor(coreComplete ? 'Complete' : hasCoreReport ? 'In Progress' : 'Pending')}>{getStatusIcon(coreComplete ? 'Complete' : hasCoreReport ? 'In Progress' : 'Pending')}{coreComplete ? 'Complete' : hasCoreReport ? 'In Progress' : 'Pending'}</span>
          <Button variant="outline" onClick={handleViewCoreReport} disabled={!hasCoreReport} className="order-core-report-button"><FileText aria-hidden="true" />View Core Testing Report</Button>
        </div>
      </section>}

      {/* Transformers Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b-2 border-gray-200">
              <tr>
                <th className="text-left p-4 font-medium text-gray-700">Transformer Id ⬆</th>
                {isPT ? (
                  <th className="text-center p-4 font-medium text-gray-700">PT Final Testing</th>
                ) : (
                  <>
                    <th className="text-center p-4 font-medium text-gray-700">After Secondary</th>
                    <th className="text-center p-4 font-medium text-gray-700">After Primary</th>
                    <th className="text-center p-4 font-medium text-gray-700">CT Final Test</th>
                  </>
                )}
                <th className="text-center p-4 font-medium text-gray-700">Report</th>
              </tr>
            </thead>
            <tbody>
              {filteredUnits.map((unit, index) => {
                const allComplete = isAllTestsComplete(unit);

                return (
                  <tr
                    key={unit.id}
                    className={`border-b border-gray-200 hover:bg-gray-50 transition-colors ${index % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'
                      }`}
                  >
                    {/* Transformer ID */}
                    <td className="p-4">
                      <p className="font-medium font-mono">{unit.transformerId}</p>
                    </td>

                    {/* PT Test Or CT Tests */}
                    {isPT ? (
                      <td className="p-4">
                        <div className="flex flex-col items-center gap-2">
                          <Badge className={`${getStatusColor(unit.ptTestStatus || 'Pending')} flex items-center gap-1`}>
                            {getStatusIcon(unit.ptTestStatus || 'Pending')}
                            {unit.ptTestStatus || 'Pending'}
                          </Badge>
                          {unit.ptTestStatus === 'Complete' && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs h-7 gap-1"
                              onClick={() => handleViewReport(unit.transformerId, 'PT Test')}
                            >
                              <FileText className="w-3 h-3" />
                              View Report
                            </Button>
                          )}
                        </div>
                      </td>
                    ) : (
                      <>
                        {/* After Secondary Test */}
                        <td className="p-4">
                          <div className="flex flex-col items-center gap-2">
                            <Badge className={`${getStatusColor(unit.secondaryTestStatus)} flex items-center gap-1`}>
                              {getStatusIcon(unit.secondaryTestStatus)}
                              {unit.secondaryTestStatus}
                            </Badge>
                            {unit.secondaryTestStatus === 'Complete' && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-xs h-7 gap-1"
                                onClick={() => handleViewReport(unit.transformerId, 'After Secondary Test')}
                              >
                                <FileText className="w-3 h-3" />
                                View Report
                              </Button>
                            )}
                          </div>
                        </td>

                        {/* After Primary Test */}
                        <td className="p-4">
                          <div className="flex flex-col items-center gap-2">
                            <Badge className={`${getStatusColor(unit.primaryTestStatus)} flex items-center gap-1`}>
                              {getStatusIcon(unit.primaryTestStatus)}
                              {unit.primaryTestStatus}
                            </Badge>
                            {unit.primaryTestStatus === 'Complete' && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-xs h-7 gap-1"
                                onClick={() => handleViewReport(unit.transformerId, 'After Primary Test')}
                              >
                                <FileText className="w-3 h-3" />
                                View Report
                              </Button>
                            )}
                          </div>
                        </td>


                        {/* Final Test */}
                        <td className="p-4">
                          <div className="flex flex-col items-center gap-2">
                            <Badge className={`${getStatusColor(unit.finalTestStatus)} flex items-center gap-1`}>
                              {getStatusIcon(unit.finalTestStatus)}
                              {unit.finalTestStatus}
                            </Badge>
                            {unit.finalTestStatus === 'Complete' && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-xs h-7 gap-1"
                                onClick={() => handleViewReport(unit.transformerId, 'Final Test')}
                              >
                                <FileText className="w-3 h-3" />
                                View Report
                              </Button>
                            )}
                          </div>
                        </td>
                      </>
                    )}

                    {/* Report Status & Full Report */}
                    <td className="p-4">
                      <div className="flex flex-col items-center gap-2">
                        <Badge className={`${getStatusColor(unit.reportStatus)} flex items-center gap-1`}>
                          {unit.reportStatus}
                        </Badge>
                        {allComplete && (
                          <Button
                            size="sm"
                            className="order-full-report-button text-xs h-8 gap-1"
                            onClick={() => handleDownloadFullReport(unit.transformerId)}
                          >
                            <Download className="w-3 h-3" />
                            Download Full Report
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {filteredUnits.length === 0 && (
          <div className="text-center py-12 text-gray-500">
            <Search className="w-12 h-12 mx-auto mb-2 text-gray-400" />
            <p>No transformers found</p>
            <p className="text-sm mt-1">Try adjusting your search criteria</p>
          </div>
        )}
      </Card>

      <section className="order-summary-grid" aria-label="Transformer testing summary">
        {[
          {label: 'All tests complete', count: completedCount},
          {label: 'In progress', count: inProgressCount},
          {label: 'Not started', count: Math.max(0, order.quantity - completedCount - inProgressCount - rejectedCount)},
          {label: 'Needs review', count: rejectedCount},
        ].map(metric => <div className="order-summary-metric" key={metric.label}>
          <span>{metric.label}</span><strong>{metric.count}</strong>
        </div>)}
      </section>

      <section className="order-testing-progress" aria-label="Testing Progress Tracking">
        <div className="order-progress-heading"><h3>Testing progress</h3><p>Completed transformers at each testing stage</p></div>
        <div className="order-progress-list">
          {progressStages.map(stage => {
            const percentage = order.quantity > 0 ? Math.min(100, Math.max(0, Math.round(stage.complete / order.quantity * 100))) : 0;
            return <div className="order-progress-row" key={stage.label}>
              <div className="order-progress-label"><span>{stage.label}</span><span><strong>{stage.complete}</strong> / {order.quantity} complete</span></div>
              <div role="progressbar" aria-label={stage.label} aria-valuemin={0} aria-valuemax={order.quantity || 1} aria-valuenow={stage.complete} aria-valuetext={stage.complete + ' of ' + order.quantity + ' transformers complete'} className="order-progress-track">
                <div className="order-progress-fill" style={{width: percentage + '%'}} />
              </div>
            </div>;
          })}
        </div>
      </section>

      {/* Report Modal removed */}
    </div>
  );
}
