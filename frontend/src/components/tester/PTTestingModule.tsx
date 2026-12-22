import { useRouteState } from '../../utils/useRouteState';
import { routeOrder, routeTransformer } from '../../utils/routeData';
import { User } from '../../App';
import { PTAssignedOrders } from './PTAssignedOrders';
import { PTTestingReport } from './PTTestingReport';
import { PTTransformersList, Transformer } from './PTTransformersList';

interface PTTestingModuleProps {
  user?: User;
}

export function PTTestingModule({ user }: PTTestingModuleProps) {
  const [selectedOrder, setSelectedOrder] = useRouteState<any | null>("order", null, {load: routeOrder, clear: ["unit", "test-step", "core-number", "core-type", "core-id", "core-class", "core"]});
  const [selectedTransformer, setSelectedTransformer] = useRouteState<Transformer | null>("unit", null, {load: routeTransformer, id: value => value?.uniqueId || "", clear: ["core", "core-number", "core-type", "core-id", "core-class"]});
  const [activeTab, setActiveTab] = useRouteState<'active' | 'completed'>("queue-tab", 'active');

  const handleStartTesting = (order: any) => {
    setSelectedOrder(order);
  };

  const handleTransformerSelect = (transformer: Transformer) => {
    setSelectedTransformer(transformer);
  };

  const handleBackToOrders = () => {
    setSelectedOrder(null);
    setSelectedTransformer(null);
  };

  const handleBackToList = () => {
    setSelectedTransformer(null);
  };

  if (selectedTransformer) {
    return <PTTestingReport order={selectedOrder} transformer={selectedTransformer} onBack={handleBackToList} user={user} />;
  }

  if (selectedOrder) {
    return <PTTransformersList order={selectedOrder} onStartTest={handleTransformerSelect} onBack={handleBackToOrders} />;
  }

  return <PTAssignedOrders onStartTesting={handleStartTesting} activeTab={activeTab} setActiveTab={setActiveTab} />;
}
