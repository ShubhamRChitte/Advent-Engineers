import { useRouteState } from '../../utils/useRouteState';
import { routeOrder, routeTransformer } from '../../utils/routeData';
import { useEffect, useState } from 'react';
import {Button} from '../ui/button';
import {LoadState} from '../common/LoadState';
import {ArrowLeft, Printer, LockKeyhole} from 'lucide-react';
import axios from '@/utils/axiosConfig';
import { AfterPrimaryOrdersList } from './AfterPrimaryOrdersList';
import { AfterPrimaryTransformersList, Transformer as AfterPrimaryTransformer } from './AfterPrimaryTransformersList';
import { AfterPrimaryMeteringReport } from './AfterPrimaryMeteringReport';
import { AfterPrimaryPSReport } from './AfterPrimaryPSReport';
import { AfterPrimaryProtectionReport } from './AfterPrimaryProtectionReport';
import { useCTTimer } from '../../utils/useCTTimer';
import { CTTimerBadge } from './CTTimerBadge';
import { toast } from 'sonner';

// Updated to match the API response structure
interface Order {
  _id: string; 
  jobId: string;
  clientName: string; 
  transformerCount?: number; 
  assignedDate: string;
  status: string;
  priority: string;
  assignedUnitIds?: string[]; 
  quantity?: number;
  transformerQuantity?: number;
  deadline?: string;
  transformerName?: string;
  ratio?: string[];
  primaryCurrents?: string[];
  ratedSecondaryCurrent?: number;
  nominalSystemVoltage?: number | string;
  coreDetails?: any[];
}

interface CoreConfig {
  coreNumber: number;
  coreType: 'metering' | 'ps' | 'protection';
  coreId: string;
  accuracyClass?: string | undefined;
}

import { OrderReportsView } from '../entry/OrderReportsView';

type ViewType = 'orders' | 'transformers' | 'report' | 'order-reports';

interface AfterPrimaryTestingModuleProps {
  userName?: string;
}

export function AfterPrimaryTestingModule({ userName }: AfterPrimaryTestingModuleProps) {
  const [currentView, setCurrentView] = useRouteState<ViewType>("test-step", "orders");
  const [selectedOrder, setSelectedOrder] = useRouteState<Order | null>("order", null, {load: routeOrder, clear: ["unit", "core", "test-step"]});
  const [selectedTransformer, setSelectedTransformer] = useRouteState<AfterPrimaryTransformer | null>("unit", null, {load: routeTransformer, id: value => value?.uniqueId || "", clear: ["core"]});
  const [selectedCore, setSelectedCore] = useRouteState<CoreConfig | null>("core", null);
  const [selectedPrimary, setSelectedPrimary] = useRouteState<string>("primary-current", "");
  const [selectedSecondary, setSelectedSecondary] = useRouteState<string>("secondary-current", "");
  const [liveUnit, setLiveUnit] = useState<any>(null);
  const [stageError, setStageError] = useState(false);
  const [retryStage, setRetryStage] = useState(0);
  const stageChecked = !!liveUnit && liveUnit.uniqueId === selectedTransformer?.uniqueId;
  const reportReadOnly = stageChecked && liveUnit.currentStage !== 'primary';

  useEffect(() => {
    if (currentView !== 'report' || !selectedTransformer?.uniqueId) { setLiveUnit(null); return; }
    let disposed = false;
    let verified = false;
    const refreshStage = async () => {
      try {
        const {data} = await axios.get('/transformers/' + encodeURIComponent(selectedTransformer.uniqueId));
        if (!disposed) { verified = true; setLiveUnit(data); setStageError(false); }
      } catch {
        if (!disposed && !verified) setStageError(true);
      }
    };
    void refreshStage();
    const refresh = () => { if (document.visibilityState === 'visible') void refreshStage(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { disposed = true; window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [currentView, selectedTransformer?.uniqueId, retryStage]);

  // ── CT Delay Timer (after_primary: coreCount drives 5min vs 20min) ────────
  const apCoreCount = (selectedTransformer as any)?.cores?.length
    || (selectedTransformer as any)?.coreDetails?.length
    || 1;
  const { timeLeftMs: ctTimeLeftMs, isOverdue: ctIsOverdue, expectedMinutes: ctExpectedMinutes, endTimer: ctEndTimer } = useCTTimer({
    transformerId: (selectedTransformer as any)?._id || selectedTransformer?.uniqueId || '',
    orderId:       selectedOrder?._id || '',
    jobId:         selectedOrder?.jobId || '',
    stage:         'after_primary',
    testerName:    userName || 'After-Primary Tester',
    role:          'after-primary-tester',
    coreCount:     apCoreCount,
    enabled:       !!selectedTransformer && currentView === 'report' && stageChecked && !reportReadOnly && !stageError
  });

  const handleStartTesting = (order: any) => {
    setSelectedOrder(order);
    setCurrentView('transformers');
  };

  const handleViewReports = (order: Order) => {
    setSelectedOrder(order);
    setCurrentView('order-reports');
  };

  const handleStartTest = async (transformer: AfterPrimaryTransformer) => {
    setSelectedTransformer(transformer);
    if (transformer.cores && transformer.cores.length > 0) {
      const firstCore = transformer.cores[0];
      const coreFromOrder = selectedOrder?.coreDetails?.[firstCore.coreNumber - 1];
      const secondaryVal = coreFromOrder?.secondaryCurrent || selectedOrder?.ratedSecondaryCurrent || '1';
      const primaryVal = coreFromOrder?.primaryCurrent || selectedOrder?.primaryCurrents?.[0] || (selectedOrder?.ratio?.[0]?.split('/')[0] || '');
      
      setSelectedCore(firstCore);
      setSelectedPrimary(String(primaryVal));
      setSelectedSecondary(String(secondaryVal));
      setCurrentView('report');
    } else {
      toast.error("No cores configured for this transformer.");
    }
  };

  const handleBackToOrders = () => {
    setCurrentView('orders');
    setSelectedOrder(null);
    setSelectedTransformer(null);
    setSelectedCore(null);
  };

  const handleBackToTransformers = async () => {
    // Re-fetch fresh transformer data so AfterPrimaryTransformersList sees latest test results
    if (selectedTransformer?.uniqueId) {
      try {
        const res = await axios.get(`/transformers/${selectedTransformer.uniqueId}`, { withCredentials: true });
        if (res.data) {
          setSelectedTransformer(prev => prev ? { ...prev, testHistory: res.data.testHistory } : prev);
        }
      } catch (err) {
        console.error('[AfterPrimaryModule] Failed to refresh transformer after report:', err);
      }
    }
    setCurrentView('transformers');
    setSelectedTransformer(null);
    setSelectedCore(null);
  };

  const renderView = () => {
    // Orders List View
    if (currentView === 'orders') {
      return <AfterPrimaryOrdersList onStartTesting={handleStartTesting} onViewReports={handleViewReports} />;
    }

    // Reports View
    if (currentView === 'order-reports' && selectedOrder) {
      return (
        <div className="bg-white p-6 rounded-lg shadow-sm">
          <OrderReportsView
            order={selectedOrder}
            clientName={selectedOrder.clientName || 'Unknown'}
            onBack={handleBackToOrders}
          />
        </div>
      );
    }

    // Transformers List View
    if (currentView === 'transformers' && selectedOrder) {
      return (
        <AfterPrimaryTransformersList
          order={selectedOrder as any}
          onStartTest={handleStartTest}
          onBack={handleBackToOrders}
        />
      );
    }

    // Report View - Route to correct report based on core type
    if (currentView === 'report' && selectedTransformer && selectedCore) {
      if (stageError || !stageChecked) return <div>
        <Button variant="outline" onClick={handleBackToTransformers}>Back to Transformers</Button>
        <LoadState loading={!stageError} error={stageError} onRetry={() => setRetryStage(value => value + 1)} subject="current testing stage" />
      </div>;
      const reportTransformer = {...selectedTransformer, currentStage: liveUnit.currentStage, testHistory: liveUnit.testHistory};
      const testerName = userName || 'Primary Tester';

      // Find if there is a next core for this transformer
      const currentIndex = selectedTransformer.cores.findIndex(
        c => c.coreNumber === selectedCore.coreNumber
      );
      const hasNext = currentIndex !== -1 && currentIndex < selectedTransformer.cores.length - 1;
      const onNext = hasNext ? () => {
        const nextCore = selectedTransformer.cores[currentIndex + 1];
        const coreFromOrder = selectedOrder?.coreDetails?.[nextCore.coreNumber - 1];
        const secondaryVal = coreFromOrder?.secondaryCurrent || selectedOrder?.ratedSecondaryCurrent || '1';
        const primaryVal = coreFromOrder?.primaryCurrent || selectedOrder?.primaryCurrents?.[0] || (selectedOrder?.ratio?.[0]?.split('/')[0] || '');
        
        setSelectedCore(nextCore);
        setSelectedPrimary(String(primaryVal));
        setSelectedSecondary(String(secondaryVal));
      } : undefined;

      const hasPrev = currentIndex > 0;
      const onPrev = hasPrev ? () => {
        const prevCore = selectedTransformer.cores[currentIndex - 1];
        const coreFromOrder = selectedOrder?.coreDetails?.[prevCore.coreNumber - 1];
        const secondaryVal = coreFromOrder?.secondaryCurrent || selectedOrder?.ratedSecondaryCurrent || '1';
        const primaryVal = coreFromOrder?.primaryCurrent || selectedOrder?.primaryCurrents?.[0] || (selectedOrder?.ratio?.[0]?.split('/')[0] || '');
        
        setSelectedCore(prevCore);
        setSelectedPrimary(String(primaryVal));
        setSelectedSecondary(String(secondaryVal));
      } : undefined;

      const reportKey = `${selectedTransformer.uniqueId}-${selectedCore.coreId}-${liveUnit.currentStage}`;

      if (selectedCore.coreType === 'metering') {
        return (
          <AfterPrimaryMeteringReport
            key={reportKey}
            transformer={reportTransformer}
            core={selectedCore}
            testerName={testerName}
            onBack={handleBackToTransformers}
            onFail={handleBackToOrders}
            order={selectedOrder}
            primaryCurrent={selectedPrimary}
            secondaryCurrent={selectedSecondary}
            onCompleteTimer={ctEndTimer}
            onNext={onNext}
            onPrev={onPrev}
          />
        );
      }

      if (selectedCore.coreType === 'ps') {
        return (
          <AfterPrimaryPSReport
            key={reportKey}
            transformer={reportTransformer}
            core={selectedCore}
            testerName={testerName}
            onBack={handleBackToTransformers}
            onFail={handleBackToOrders}
            order={selectedOrder}
            primaryCurrent={selectedPrimary}
            secondaryCurrent={selectedSecondary}
            onCompleteTimer={ctEndTimer}
            onNext={onNext}
            onPrev={onPrev}
          />
        );
      }

      if (selectedCore.coreType === 'protection') {
        return (
          <AfterPrimaryProtectionReport
            key={reportKey}
            transformer={reportTransformer}
            core={selectedCore}
            testerName={testerName}
            onBack={handleBackToTransformers}
            onFail={handleBackToOrders}
            order={selectedOrder}
            primaryCurrent={selectedPrimary}
            secondaryCurrent={selectedSecondary}
            onCompleteTimer={ctEndTimer}
            onNext={onNext}
            onPrev={onPrev}
          />
        );
      }
    }

    // Default fallback
    return <AfterPrimaryOrdersList onStartTesting={handleStartTesting} onViewReports={handleViewReports} />;
  };

  return (
    <>
    <div className="space-y-6">
      {currentView === 'report' && reportReadOnly && !stageError && <div className="space-y-3 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={handleBackToTransformers}><ArrowLeft className="h-4 w-4" />Back to Transformers</Button>
          <p className="text-sm text-gray-600 flex items-center gap-2"><LockKeyhole className="h-4 w-4" />Approved Primary report - read only</p>
          <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" />Print</Button>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Approved report cores">
          {selectedTransformer?.cores.map(core => <Button key={core.coreNumber} variant={selectedCore?.coreNumber === core.coreNumber ? 'default' : 'outline'} onClick={() => {
            setSelectedCore(core);
            const config = selectedOrder?.coreDetails?.[core.coreNumber - 1];
            setSelectedPrimary(String(config?.primaryCurrent || selectedOrder?.primaryCurrents?.[0] || selectedOrder?.ratio?.[0]?.split('/')[0] || ''));
            setSelectedSecondary(String(config?.secondaryCurrent || selectedOrder?.ratedSecondaryCurrent || '1'));
          }}>Core {core.coreNumber}: {core.coreType === 'ps' ? 'PS' : core.coreType}</Button>)}
        </div>
      </div>}
      {(currentView === 'report' && stageChecked && !reportReadOnly && !stageError) && (
        <CTTimerBadge timeLeftMs={ctTimeLeftMs} isOverdue={ctIsOverdue} expectedMinutes={ctExpectedMinutes} title="Primary Testing" />
      )}
      {renderView()}
    </div>
    </>
  );
}
