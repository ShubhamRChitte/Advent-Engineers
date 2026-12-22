import { useRouteState } from '../../utils/useRouteState';
import { routeOrder } from '../../utils/routeData';
import { PreTestBatchModule } from './PreTestBatchModule';
import { useEffect } from 'react';
import axios from '@/utils/axiosConfig';
import { CoreTestingOrders, CoreTestingOrder } from './CoreTestingOrders';
import { CoreTypeSelection } from './CoreTypeSelection';
import { CoreTestingForm } from './CoreTestingForm';
import { Orders } from './Orders';
import { Card } from '../ui/card';
import { User } from '../../App';

type CoreType = 'Metering' | 'PS' | 'Protection';
type TabView = 'testing' | 'orders';

interface CoreTrackingDashboardProps {
  user?: User;
}

export function CoreTrackingDashboard({ user }: CoreTrackingDashboardProps) {
  const [activeTab, setActiveTab] = useRouteState<TabView>("core-tab", "testing");
  const [stockRequest, setStockRequest] = useRouteState<{ coreType: CoreType; count: number } | null>('stock-request', null);
  const [selectedOrder, setSelectedOrder] = useRouteState<CoreTestingOrder | null>("order", null, {load: routeOrder, clear: ["core-type", "read-only"]});
  const [selectedCoreType, setSelectedCoreType] = useRouteState<CoreType | null>("core-type", null);
  const [isCoreTypeReadOnly, setIsCoreTypeReadOnly] = useRouteState('read-only', false);

  const handleStartTesting = (order: CoreTestingOrder, coreType: CoreType, isReadOnly: boolean = false) => {
    setSelectedOrder(order);
    setSelectedCoreType(coreType);
    setIsCoreTypeReadOnly(isReadOnly);
  };

  const handleBack = () => {
    setSelectedCoreType(null);
    setSelectedOrder(null);
    setIsCoreTypeReadOnly(false);
  };

  // Render testing flow
  const renderTestingView = () => {
    // Show testing form if core type is selected
    if (selectedOrder && selectedCoreType) {
      return (
        <CoreTestingForm
          order={selectedOrder}
          coreType={selectedCoreType}
          onBack={handleBack}
          user={user}
          isReadOnly={selectedOrder['isReadOnly'] || isCoreTypeReadOnly}
        />
      );
    }

    // Show orders list by default
    return <CoreTestingOrders onStartTesting={handleStartTesting} user={user} onCreateStock={(coreType, count) => setStockRequest({coreType, count})} />;
  };

  if (stockRequest) return <PreTestBatchModule user={user} defaultCoreType={stockRequest.coreType} defaultCount={stockRequest.count} onBack={() => setStockRequest(null)} />;

  return (
    <div className="space-y-4">
      {/* Tabs - Only show when not in testing flow */}
      {!selectedOrder && (
        <Card className="p-1">
          <div className="flex gap-1">
            <button
              onClick={() => setActiveTab('testing')}
              className={`flex-1 px-4 py-2 text-sm rounded transition-colors ${activeTab === 'testing'
                ? 'bg-[#003a70] text-white'
                : 'text-gray-600 hover:bg-gray-100'
                }`}
            >
              Active Testing
            </button>
            <button
              onClick={() => setActiveTab('orders')}
              className={`flex-1 px-4 py-2 text-sm rounded transition-colors ${activeTab === 'orders'
                ? 'bg-[#003a70] text-white'
                : 'text-gray-600 hover:bg-gray-100'
                }`}
            >
              Completed Reports
            </button>
          </div>
        </Card>
      )}

      {/* Content */}
      {activeTab === 'testing' ? renderTestingView() : <Orders user={user as User} />}
    </div>
  );
}
