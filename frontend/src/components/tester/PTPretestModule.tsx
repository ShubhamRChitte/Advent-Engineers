import { useRouteState } from '../../utils/useRouteState';
import { routeOrder, routeTransformer } from '../../utils/routeData';
import { User } from '../../App';
import { PTAssignedOrders } from './PTAssignedOrders';
import { PTPretestReport } from './PTPretestReport';
import { PTTransformersList, Transformer } from './PTTransformersList';

interface PTPretestModuleProps {
  user?: User;
}

export function PTPretestModule({ user }: PTPretestModuleProps) {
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
    return <PTPretestReport order={selectedOrder} transformer={selectedTransformer} onBack={handleBackToList} user={user} />;
  }

  if (selectedOrder) {
    return <PTTransformersList order={selectedOrder} onStartTest={handleTransformerSelect} onBack={handleBackToOrders} testStage="pretest" />;
  }

  return <PTAssignedOrders onStartTesting={handleStartTesting} endpoint={`/pt-pretests/assigned-orders`} activeTab={activeTab} setActiveTab={setActiveTab} />;
}

