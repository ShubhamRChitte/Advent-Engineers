import { LoadState } from '../common/LoadState';
import { useRouteState } from '../../utils/useRouteState';
import { formatDate } from '@/utils/formatDate';
import { useState, useEffect } from 'react';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { PlayCircle, Search, Eye } from 'lucide-react';
import axios from '@/utils/axiosConfig';

interface Order {
  _id: string; // Updated to match backend
  jobId: string;
  clientName: string;
  quantity: number;
  transformerQuantity?: number;
  assignedDate: string;
  deadline: string;
  status: string;
  priority: string;
  assignedUnitIds?: string[]; // Added
  activeUnitsCount?: number; // Added
}

interface PTAssignedOrdersProps {
  onStartTesting: (order: Order) => void;
  onViewReports?: (order: Order) => void;
  refreshTrigger?: number; // Added to trigger re-fetch
  endpoint?: string; // Added to support different endpoints
  activeTab?: 'active' | 'completed';
  setActiveTab?: (tab: 'active' | 'completed') => void;
}

export function PTAssignedOrders({ 
  onStartTesting, 
  refreshTrigger = 0, 
  endpoint = `/pt-tests/assigned-orders`,
  activeTab: externalActiveTab,
  setActiveTab: externalSetActiveTab
}: PTAssignedOrdersProps) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [internalActiveTab, setInternalActiveTab] = useState<'active' | 'completed'>('active');
  const activeTab = externalActiveTab !== undefined ? externalActiveTab : internalActiveTab;
  const setActiveTab = externalSetActiveTab !== undefined ? externalSetActiveTab : setInternalActiveTab;
  const [searchQuery, setSearchQuery] = useRouteState("queue-search", "", {replace:true});
  const [selectedStatus, setSelectedStatus] = useRouteState<string>("queue-status", "all", {replace:true});

  useEffect(() => {
    fetchOrders();
  }, [refreshTrigger, activeTab]);

  const fetchOrders = async () => {
    try {
      setLoading(true); setLoadError(false);
      // Use the provided endpoint or default to pt-tests
      const response = await axios.get(endpoint, {
        withCredentials: true
      });

      const allOrders: Order[] = response.data.success ? response.data.orders : [];

      if (activeTab === 'active') {
        // Show orders that are currently in a testing stage
        // "PT Pre-Testing Completed" means it's ready for Final PT, so it should be ACTIVE for Final PT tester
        setOrders(allOrders.filter(o => {
          const s = (o.status || '').toLowerCase();
          const isFinalEndpoint = endpoint.includes('pt-tests') && !endpoint.includes('pt-pretests');
          
          if (s === 'completed' || s === 'shipped' || s === 'dispatch') return false;
          if (isFinalEndpoint) {
              if (o.activeUnitsCount !== undefined && o.activeUnitsCount === 0) {
                  return false;
              }
              // For Final PT, "PT Pre-Testing Completed" is actually the STARTING point
              return s !== 'pt testing completed' && s !== 'pt final testing completed';
          } else {
              // For PT Pretesting: an order is Active only when there are still transformers
              // that have NOT been approved. activeUnitsCount is computed by the backend
              // by counting transformers in pt_pretest/pt_pretest_failed stage that are not approved.
              // An order is completed ONLY when EVERY transformer has been approved (activeUnitsCount === 0).
              if (o.activeUnitsCount !== undefined && o.activeUnitsCount === 0) {
                  return false; // All transformers approved — belongs in Completed tab
              }
              return true; // At least one transformer still pending — belongs in Active tab
          }
        }));
      } else {
        // Show orders that have finished this specific testing phase
        setOrders(allOrders.filter(o => {
          const s = (o.status || '').toLowerCase();
          const isFinalEndpoint = endpoint.includes('pt-tests') && !endpoint.includes('pt-pretests');
          
          if (s === 'completed' || s === 'shipped' || s === 'dispatch') return true;
          if (isFinalEndpoint) {
              return s === 'pt testing completed' || s === 'pt final testing completed' || (o.activeUnitsCount !== undefined && o.activeUnitsCount === 0);
          } else {
              // For PT Pretesting: an order is Completed ONLY when every transformer
              // has been approved (activeUnitsCount === 0). Partial approvals keep the
              // order in Active.
              return o.activeUnitsCount !== undefined && o.activeUnitsCount === 0;
          }
        }));
      }
    } catch (error) {
      setLoadError(true);
      console.error("Error fetching PT orders:", error);
    } finally {
      setLoading(false);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'assigned': return 'bg-blue-100 text-blue-700';
      case 'in-testing': return 'bg-yellow-100 text-yellow-700';
      case 'completed': return 'bg-green-100 text-green-700';
      default: return 'bg-gray-100 text-gray-700';
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'Low': return 'bg-green-100 text-green-700';
      case 'Medium': return 'bg-orange-100 text-orange-700';
      case 'High': return 'bg-red-100 text-red-700';
      default: return 'bg-gray-100 text-gray-700';
    }
  };

  const phaseStatus = (order: Order) => activeTab === 'completed' ? 'completed' : /in[ -](testing|progress)/i.test(order.status || '') ? 'in-testing' : 'assigned';
  const filteredOrders = orders.filter((order) => {
    const q = searchQuery.toLowerCase().trim();
    const status = order.status || '';

    let matchesSearch = true;
    if (q) {
      const normalJobId = (order.jobId || '').toLowerCase().replace(/\s+/g, '');
      const normalQuery = q.replace(/\s+/g, '');

      const extractedJobMatch = q.match(/job-?\d{4}-?\d{1,4}/i)?.[0];
      const isTransformerSearch = q.startsWith('tr-') && q.includes(normalJobId);

      const jobMatch = normalJobId.includes(normalQuery) ||
        (normalQuery.length > 5 && normalJobId.length > 0 && normalQuery.includes(normalJobId)) ||
        (extractedJobMatch && normalJobId.includes(extractedJobMatch.toLowerCase().replace(/\s+/g, '')));

      matchesSearch = jobMatch || isTransformerSearch || (order.clientName || '').toLowerCase().includes(q);
    }

    return matchesSearch && (selectedStatus === 'all' || phaseStatus(order) === selectedStatus);
  }).sort((a, b) => {
    const dateA = new Date((a as any).createdAt || a.assignedDate || a.deadline || 0).getTime();
    const dateB = new Date((b as any).createdAt || b.assignedDate || b.deadline || 0).getTime();
    return dateB - dateA; // Descending order (newest first)
  });

  const statusCounts = {
    all: orders.length,
    assigned: orders.filter(order => phaseStatus(order) === 'assigned').length,
    inTesting: orders.filter(order => phaseStatus(order) === 'in-testing').length,
    completed: orders.filter(order => phaseStatus(order) === 'completed').length,
  };

  if (loadError) return <LoadState error={loadError} onRetry={fetchOrders} subject="PT orders" />;
  if (loading) {
    return <div className="p-8 text-center text-gray-500">Loading PT orders...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex space-x-2 bg-gray-100 p-1 rounded-lg">
          <button
            onClick={() => { setActiveTab('active'); setSelectedStatus('all'); }}
            className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
              activeTab === 'active' 
                ? 'bg-white text-[#003a70] shadow-sm' 
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            Active Orders
          </button>
          <button
            onClick={() => { setActiveTab('completed'); setSelectedStatus('all'); }}
            className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
              activeTab === 'completed' 
                ? 'bg-white text-[#003a70] shadow-sm' 
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            Completed Orders
          </button>
        </div>
      </div>


      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="p-4 bg-gradient-to-br from-blue-50 to-blue-100 border-blue-300 cursor-pointer hover:shadow-md transition-shadow" onClick={() => setSelectedStatus('all')}>
          <p className="text-sm text-gray-600">All Orders</p>
          <p className="text-2xl font-bold text-blue-700 mt-1">{statusCounts.all}</p>
        </Card>
        <Card className="p-4 bg-gradient-to-br from-blue-50 to-blue-100 border-blue-300 cursor-pointer hover:shadow-md transition-shadow" onClick={() => setSelectedStatus('assigned')}>
          <p className="text-sm text-gray-600">Active / Assigned</p>
          <p className="text-2xl font-bold text-blue-700 mt-1">{statusCounts.assigned}</p>
        </Card>
        <Card className="p-4 bg-gradient-to-br from-purple-50 to-purple-100 border-purple-300 cursor-pointer hover:shadow-md transition-shadow" onClick={() => setSelectedStatus('in-testing')}>
          <p className="text-sm text-gray-600">In Testing</p>
          <p className="text-2xl font-bold text-purple-700 mt-1">{statusCounts.inTesting}</p>
        </Card>
        <Card className="p-4 bg-gradient-to-br from-green-50 to-green-100 border-green-300 cursor-pointer hover:shadow-md transition-shadow" onClick={() => setSelectedStatus('completed')}>
          <p className="text-sm text-gray-600">Completed</p>
          <p className="text-2xl font-bold text-green-700 mt-1">{statusCounts.completed}</p>
        </Card>
      </div>

      {/* Search and Filters */}
      <div className="flex flex-col lg:flex-row gap-4">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
          <Input
            placeholder="Search by Job ID or Transformer ID..."
            className="pl-9 w-full bg-white shadow-sm"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Orders Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200">
               <tr>
                <th className="text-left p-4 text-sm">Job ID</th>
                <th className="text-left p-4 text-sm">Client</th>
                <th className="text-center p-4 text-sm">Assigned / Total</th>
                <th className="text-left p-4 text-sm">Order Date</th>
                <th className="text-center p-4 text-sm">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredOrders.length > 0 ? (
                filteredOrders.map((order) => {
                  const totalQty = order.quantity || order.transformerQuantity || 0;
                  const assignedQty = order.assignedUnitIds ? order.assignedUnitIds.length : totalQty;
                  
                  // Fix: pt-pretests also includes pt-tests, so we must be specific
                  const isFinalEndpoint = endpoint.includes('pt-tests') && !endpoint.includes('pt-pretests');
                  const statusLower = (order.status || '').toLowerCase();
                  
                  // Logic:
                  // If we're in Final PT (pt-tests): Only mark as completed if it's FINAL completed.
                  // If we're in Pre-test (pt-pretests): Mark as completed only when ALL transformers
                  // are approved (activeUnitsCount === 0). This matches the filter logic above.
                  const isCompleted = isFinalEndpoint
                    ? (statusLower.includes('pt final testing completed') || statusLower === 'completed' || statusLower === 'pt testing completed')
                    : (order.activeUnitsCount !== undefined && order.activeUnitsCount === 0);

                  return (
                    <tr key={order._id} className="border-b border-gray-100 hover:bg-gray-50">
                      <td className="p-4 font-medium">{order.jobId}</td>
                      <td className="p-4">{order.clientName}</td>
                      <td className="p-4 text-center">
                        <Badge variant="outline" className="bg-blue-50">
                          {assignedQty} / {totalQty}
                        </Badge>
                      </td>
                      <td className="p-4 text-sm">
                        {formatDate(new Date((order as any).createdAt || order.assignedDate || order.deadline))}
                      </td>
                      <td className="p-4">
                        <div className="flex justify-center flex-col sm:flex-row gap-2">
                           <Button 
                            size="sm" 
                            className={(isCompleted || activeTab === 'completed') ? "bg-green-600 hover:bg-green-700 w-full" : "bg-[#003a70] hover:bg-blue-900 w-full text-white"}
                            onClick={() => onStartTesting && onStartTesting(order)}
                          >
                            {(isCompleted || activeTab === 'completed') ? <Eye className="w-4 h-4 mr-2" /> : <PlayCircle className="w-4 h-4 mr-2" />}
                            {(isCompleted || activeTab === 'completed') ? 'View Report' : 'Start / Continue'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-gray-500">
                    {activeTab === 'active' ? 'No active PT orders found.' : 'No completed PT orders found.'}
                  </td>
                </tr>
              )}

            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
