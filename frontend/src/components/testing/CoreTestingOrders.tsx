import { LoadState } from '../common/LoadState';
import { useRouteState } from '../../utils/useRouteState';
import { formatDate } from '@/utils/formatDate';
import { useEffect, useState } from 'react';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import axios from '@/utils/axiosConfig';
import { CoreTypeSelection } from './CoreTypeSelection';
import {
  Package,
  Clock,
  ChevronRight,
  Zap,
  Shield,
  Search
} from 'lucide-react';


// const backendURL = process.env.REACT_APP_BACKEND_URL;


export interface CoreTypeConfig {
  type: 'Metering' | 'PS' | 'Protection';
}

export interface CoreTestingOrder {
  _id?: string;
  id?: string;
  orderId?: string; // Some views might populate this or mainOrderId
  mainOrderId?: string;
  jobId: string;
  clientName: string;
  transformerName: string;
  transformerType: string;
  quantity?: number; // Matches API
  transformerQuantity?: number; // Legacy/Frontend alias
  coreDetails?: any[]; // Matches API
  coreConfiguration?: CoreTypeConfig[]; // Legacy
  deadline: string;
  assignedDate?: string;
  assignedBy?: string;
  priority: 'High' | 'Medium' | 'Low';
  status: 'Pending' | 'In Progress' | 'Completed' | 'Core Testing In Progress' | 'Pending Approval';
  approved?: boolean;
  instructions?: string;
  assignedUnitIds?: string[]; // Granular visibility: specific Transformer IDs assigned to user
  createdAt?: string;
  [key: string]: any; // Allow loose typing to prevent crashes on extra fields
}

interface CoreTestingOrdersProps {
  onStartTesting: (order: CoreTestingOrder, coreType: 'Metering' | 'PS' | 'Protection', isReadOnly?: boolean) => void;
  user?: any;
  type?: 'active' | 'history';
  onCreateStock?: ((coreType: 'Metering' | 'PS' | 'Protection', count: number) => void) | undefined;
}

export function CoreTestingOrders({ onStartTesting, user: _user, type = 'active', onCreateStock }: CoreTestingOrdersProps) {




  const [orders, setOrders] = useState<CoreTestingOrder[]>([]);
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState(false);
  const [searchQuery, setSearchQuery] = useRouteState("queue-search", "", {replace:true});

  const fetchOrders = () => {
    setLoading(true); setLoadError(false);
    axios
      .get(`/assigneed_orders`, {
        params: { type },
        withCredentials: true
      })
      .then((res) => {
        setOrders(res.data);
      })
      .catch((err) => {
        setLoadError(true);
        console.error("API ERROR:", err);
      }).finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchOrders();
  }, [type]);





  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'High':
        return 'bg-red-100 text-red-700';
      case 'Medium':
        return 'bg-orange-100 text-orange-700';
      case 'Low':
        return 'bg-green-100 text-green-700';
      default:
        return 'bg-gray-100 text-gray-700';
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'Completed':
        return 'bg-green-100 text-green-700';
      case 'Pending':
        return 'bg-yellow-100 text-yellow-700';
      case 'In Progress':
        return 'bg-blue-100 text-blue-700';
      default:
        return 'bg-gray-100 text-gray-700';
    }
  };

  const getCoreTypeIcon = (type: string) => {
    if (!type) return null;
    const lowerType = type.toLowerCase();
    switch (lowerType) {
      case 'metering':
        return <Zap className="w-3 h-3" />;
      case 'ps':
        return <Shield className="w-3 h-3" />;
      case 'protection':
        return <Shield className="w-3 h-3" />;
      default:
        return null;
    }
  };

  const getCoreTypeColor = (type: string) => {
    if (!type) return 'bg-gray-50 text-gray-700';
    const lowerType = type.toLowerCase();
    switch (lowerType) {
      case 'metering':
        return 'bg-purple-50 text-purple-700';
      case 'ps':
        return 'bg-blue-50 text-blue-700';
      case 'protection':
        return 'bg-orange-50 text-orange-700';
      default:
        return 'bg-gray-50 text-gray-700';
    }
  };

  // Hide orders that are strictly meant to be in the completed tab (approved === true)
  const activeOrders = orders.filter(o => {
    if (o.approved) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const jobMatch = o.jobId?.toLowerCase().includes(q);
      const clientMatch = o.clientName?.toLowerCase().includes(q);
      const transMatch = o.transformerName?.toLowerCase().includes(q);
      return jobMatch || clientMatch || transMatch;
    }
    return true;
  });

  if (loading || loadError) return <LoadState loading={loading} error={loadError} onRetry={fetchOrders} subject="core orders" />;
  return (
    <div className="space-y-4">
      {/* Header */}
      <div>
        <h2 className="text-xl font-semibold">Active Core Testing Orders</h2>
        <p className="text-sm text-gray-600 mt-1">{activeOrders.length} active order{activeOrders.length !== 1 ? 's' : ''} pending testing</p>
      </div>

      {/* Search Bar */}
      <div className="relative w-full">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <input
          type="text"
          placeholder="Search Job ID, Client, Transformer Name..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full pl-9 pr-4 py-2 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#003a70]/20 focus:border-[#003a70] transition-shadow"
        />
      </div>

      {/* Orders List */}
      <div className="space-y-3">
        {activeOrders.map((order) => {
          return (
            <Card key={order._id} className="p-4 hover:shadow-md transition-shadow">
              <div className="space-y-3">
                {/* Header Row */}
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <p className="text-sm font-medium text-[#003a70]">Active</p>
                    </div>
                    <p className="text-sm text-gray-600 font-semibold">{order.clientName}</p>
                    <p className="text-sm text-gray-600 font-semibold">{order.jobId}</p>
                  </div>
                </div>

                {/* Details Grid */}
                <div className="grid grid-cols-3 gap-4 text-sm border-t pt-3">
                  <div>
                    <p className="text-xs text-gray-500 font-medium">Transformer</p>
                    <p className="text-gray-900 mt-0.5 font-bold">{order.transformerName}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 font-medium">
                      {order.assignedUnitIds?.length ? 'Assigned Qty' : 'Quantity'}
                    </p>
                    <p className="text-gray-900 mt-0.5 font-bold">
                      {order.assignedUnitIds?.length || order.quantity} units
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 font-medium">Order Date</p>
                    <div className="flex items-center gap-1 mt-0.5 font-bold text-gray-900">
                      <Clock className="w-3 h-3 text-gray-400" />
                      <span>{formatDate(new Date(order['createdAt'] || order.assignedDate || order.deadline))}</span>
                    </div>
                  </div>
                </div>

                {/* Instructions */}
                {order.instructions && 
                 order.instructions.toLowerCase() !== 'none' && 
                 order.instructions.toLowerCase() !== 'n/a' && (
                  <div className="bg-blue-50 rounded p-2 border-l-2 border-blue-400">
                    <p className="text-xs text-gray-700">{order.instructions}</p>
                  </div>
                )}

                {/* Inline Core Type Selection Cards */}
                <div className="border-t pt-3 mt-3">
                  <CoreTypeSelection
                    order={order}
                    inline={true}
                    onCreateStock={onCreateStock}
                    onSelectCoreType={(coreType, isReadOnly) => onStartTesting(order, coreType, isReadOnly)}
                    onBack={fetchOrders}
                  />
                </div>
              </div>
            </Card>
          )
        })}
      </div>

      {activeOrders.length === 0 && (
        <Card className="p-8">
          <div className="text-center text-gray-500">
            <Package className="w-8 h-8 mx-auto mb-2 text-gray-400" />
            <p className="text-sm">No orders assigned</p>
          </div>
        </Card>
      )}
    </div>
  );
}
