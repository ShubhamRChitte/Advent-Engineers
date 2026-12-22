import { formatDate } from '@/utils/formatDate';
import { LoadState } from '../common/LoadState';
import { useRouteState } from '../../utils/useRouteState';
import { routeTransformer } from '../../utils/routeData';
import { useState, useEffect, useRef } from 'react';
import { useReactToPrint } from 'react-to-print';
import { Card } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { ChevronRight, FileText, Search, Calendar, LayoutGrid, Printer } from 'lucide-react';
import axios from '@/utils/axiosConfig';
import { Skeleton } from '../ui/skeleton';
import { CTCustomerReport } from './customer-report/CTCustomerReport';

// Types
interface CompletedTransformer {
    _id: string;
    jobId: string;
    uniqueId: string;
    currentStage: string;
    orderId?: any; // Populated Order Object
    testHistory?: {
        final_test?: {
            date: string;
            testedBy: string;
            status: string;
            timestamp: string;
            [key: string]: any;
        };
    };
    cores: any[];
}

interface CTReportsListProps {
    onBack: () => void;
}

export function CTReportsList({ onBack }: CTReportsListProps) {
    // Data State
    const [reports, setReports] = useState<CompletedTransformer[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);
    const [groupByJob, setGroupByJob] = useState<Record<string, CompletedTransformer[]>>({});

    // UI State
    const [selectedJobId, setSelectedJobId] = useRouteState<string | null>("job", null, {clear: ["unit"]});
    const [selectedTransformer, setSelectedTransformer] = useRouteState<CompletedTransformer | null>("unit", null, {load: routeTransformer, id: value => value?.uniqueId || ""});
    const [searchQuery, setSearchQuery] = useRouteState("report-search", "", {replace: true});
    const [selectedTester, setSelectedTester] = useState<string>('All');
    const printRef = useRef<HTMLDivElement>(null);
    const handlePrint = useReactToPrint({
        contentRef: printRef,
        documentTitle: `Advent_Engineers_CT_Customer_Report_${selectedTransformer?.uniqueId || 'Report'}`,
    });

    // Get Admin status
    const userStr = localStorage.getItem('user');
    const user = userStr ? JSON.parse(userStr) : null;
    const isAdmin = user?.role === 'admin' || 
                    user?.designation === 'Admin' || 
                    ['management', 'admin', 'office'].includes((user?.department || '').toLowerCase());

    useEffect(() => {
        fetchReports();
    }, []);

    const fetchReports = async () => {
        setLoading(true);
        setLoadError(false);
        try {
            const token = localStorage.getItem('token');
            const response = await axios.get(`/final/reports`, {
                withCredentials: true,
                headers: token ? { Authorization: `Bearer ${token}` } : {}
            });

            const data = response.data;
            setReports(data);

            // Group by Job ID
            const grouped: Record<string, CompletedTransformer[]> = {};
            data.forEach((t: CompletedTransformer) => {
                const jId = t.jobId || 'Unknown Job';
                if (!grouped[jId]) {
                    grouped[jId] = [];
                }
                grouped[jId].push(t);
            });
            setGroupByJob(grouped);

        } catch (error) {
            setLoadError(true);
            console.error("Error fetching reports:", error);
        } finally {
            setLoading(false);
        }
    };
    if (loadError) return <LoadState error={loadError} onRetry={fetchReports} subject="test reports" />;


    // --- LEVEL 3: REPORT VIEW ---
    if (selectedTransformer) {
        const orderData = selectedTransformer.orderId || {};
        const finalTest = selectedTransformer.testHistory?.final_test || {};

        return (
            <div>
                {/* Toolbar */}
                <div className="flex items-center justify-between no-print mb-6">
                    <Button variant="outline" size="sm" onClick={() => setSelectedTransformer(null)} className="gap-2">
                        <ChevronRight className="w-4 h-4 rotate-180" />
                        Back to Transformers
                    </Button>
                    <div className="flex gap-2">
                        <Badge className="bg-green-100 text-green-700 mt-1 self-center">Completed</Badge>
                        <Button variant="outline" size="sm" onClick={handlePrint} className="gap-2">
                            <Printer className="w-4 h-4" /> Print Report
                        </Button>
                    </div>
                </div>

                <div>
                    <CTCustomerReport
                        order={orderData}
                        transformer={selectedTransformer}
                        reportData={finalTest}
                        user={null}
                        printRef={printRef}
                    />
                </div>
            </div>
        );
    }

    // --- LEVEL 2: TRANSFORMERS LIST (For Selected Order) ---
    if (selectedJobId) {
        let jobTransformers = groupByJob[selectedJobId] || [];
        if (selectedTester !== 'All') {
            jobTransformers = jobTransformers.filter(t => t.testHistory?.final_test?.['tester'] === selectedTester);
        }
        const clientName = jobTransformers[0]?.orderId?.clientName || 'Unknown Client';

        return (
            <div className="space-y-6">
                <div className="flex items-center gap-4">
                    <Button variant="outline" size="sm" onClick={() => setSelectedJobId(null)} className="gap-2">
                        <ChevronRight className="w-4 h-4 rotate-180" />
                        Back to Orders
                    </Button>
                </div>
                <div>
                    <h2 className="text-2xl font-bold text-gray-800">Transformers for {selectedJobId}</h2>
                    <p className="text-gray-500 mt-1">{clientName}</p>
                </div>

                <Card className="overflow-hidden border border-gray-200">
                    <table className="w-full text-sm text-left">
                        <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 uppercase">
                            <tr>
                                <th className="p-4 font-medium">Transformer ID</th>
                                <th className="p-4 font-medium text-center">Action</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 bg-white">
                            {jobTransformers.map((t) => (
                                <tr key={t._id} className="hover:bg-blue-50/50 transition-colors">
                                    <td className="p-4 font-medium text-gray-800">{t.uniqueId}</td>
                                    <td className="p-4 text-center">
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            className="text-blue-600 hover:text-blue-800 hover:bg-blue-100 gap-2 border border-blue-200"
                                            onClick={() => setSelectedTransformer(t)}
                                        >
                                            <FileText className="w-4 h-4" />
                                            View Customer Report
                                        </Button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </Card>
            </div>
        );
    }

    // --- LEVEL 1: ORDERS LIST ---
    const getGroupLatestDate = (transformers: CompletedTransformer[]): number => {
        const dates = transformers.map(t => {
            const finalDateStr = t.testHistory?.final_test?.timestamp || t.testHistory?.final_test?.date;
            if (!finalDateStr) return 0;
            const parts = typeof finalDateStr === 'string' ? finalDateStr.split('/') : [];
            if (parts.length === 3) return new Date(`${parts[2]}-${parts[1]}-${parts[0]}`).getTime();
            return new Date(finalDateStr).getTime();
        }).filter(d => !isNaN(d) && d > 0);
        return dates.length > 0 ? Math.max(...dates) : 0;
    };

    const jobIds = Object.keys(groupByJob).sort((a, b) => getGroupLatestDate(groupByJob[b] || []) - getGroupLatestDate(groupByJob[a] || []));
    
    let filteredJobIds = jobIds;

    if (selectedTester !== 'All') {
        filteredJobIds = filteredJobIds.filter(jobId => {
            const jobTransformers = groupByJob[jobId] || [];
            return jobTransformers.some(tf => tf.testHistory?.final_test?.['tester'] === selectedTester);
        });
    }

    if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        filteredJobIds = filteredJobIds.filter(jobId => {
            if (jobId.toLowerCase().includes(query)) return true;
            const jobTransformers = groupByJob[jobId] || [];
            return jobTransformers.some(tf => tf.uniqueId?.toLowerCase().includes(query));
        });
    }

    // Extract unique testers
    const allTesters = Array.from(new Set(reports.map(t => t.testHistory?.final_test?.['tester']).filter(Boolean))).sort() as string[];

    return (
        <div className="space-y-6">
            <div className="flex flex-col gap-4">
                <div>
                    <h2 className="text-2xl font-bold text-gray-800">CT Customer Reports</h2>
                    <p className="text-gray-500 mt-1">View history of your approved CT tests</p>
                </div>

                <div className="flex items-center gap-3 w-full">
                    {isAdmin && (
                        <select
                            className="px-3 py-2 bg-white border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 min-w-[150px] w-48"
                            value={selectedTester}
                            onChange={(e) => setSelectedTester(e.target.value)}
                        >
                            <option value="All">All Testing Engineers</option>
                            {allTesters.map(tester => (
                                <option key={tester} value={tester}>{tester}</option>
                            ))}
                        </select>
                    )}

                    <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                        <Input
                            placeholder="Search Job ID or Transformer ID..."
                            className="pl-9 w-full bg-white"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                        />
                    </div>
                </div>
            </div>

            {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {[1, 2, 3, 4, 5, 6].map(i => (
                        <Card key={i} className="p-5 space-y-4">
                            <div className="flex justify-between items-start">
                                <div>
                                    <Skeleton className="h-6 w-24 mb-1" />
                                    <Skeleton className="h-4 w-32" />
                                </div>
                                <Skeleton className="h-6 w-16 rounded-full" />
                            </div>
                            <div className="space-y-2 pt-2 border-t border-gray-100">
                                <Skeleton className="h-4 w-40" />
                                <Skeleton className="h-4 w-32" />
                            </div>
                            <div className="pt-2 flex justify-end border-t border-gray-100">
                                <Skeleton className="h-4 w-28" />
                            </div>
                        </Card>
                    ))}
                </div>
            ) : jobIds.length === 0 ? (
                <Card className="p-12 border-dashed border-2 border-gray-200 bg-gray-50/50 flex flex-col items-center justify-center text-center">
                    <div className="w-16 h-16 bg-blue-50 text-blue-300 rounded-full flex items-center justify-center mb-4">
                        <FileText className="w-8 h-8" />
                    </div>
                    <h3 className="text-lg font-semibold text-gray-700">No Reports Found</h3>
                    <p className="text-gray-500 max-w-sm mt-2">
                        You haven't completed and approved any CT tests yet.
                    </p>
                </Card>
            ) : filteredJobIds.length === 0 ? (
                <Card className="p-12 border-dashed border-2 border-gray-200 bg-gray-50/50 flex flex-col items-center justify-center text-center">
                    <div className="w-16 h-16 bg-blue-50 text-blue-300 rounded-full flex items-center justify-center mb-4">
                        <Search className="w-8 h-8" />
                    </div>
                    <h3 className="text-lg font-semibold text-gray-700">No matching reports found</h3>
                    <p className="text-gray-500 max-w-sm mt-2">
                        Try adjusting your search query to find the job or transformer you are looking for.
                    </p>
                </Card>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {filteredJobIds.map(jobId => {
                        let transformers = groupByJob[jobId] || [];
                        if (selectedTester !== 'All') {
                            transformers = transformers.filter(t => t.testHistory?.final_test?.['tester'] === selectedTester);
                        }
                        const count = transformers.length;
                        const orderData = transformers[0]?.orderId || {};
                        const client = orderData.clientName || 'Unknown Client';
                        
                        // Latest test date (timestamp-based)
                        const latestTs = getGroupLatestDate(transformers);
                        const lastTestDate = latestTs > 0 ? formatDate(new Date(latestTs)) : 'N/A';

                        return (
                            <Card
                                key={jobId}
                                className="group hover:shadow-lg transition-all duration-200 border-gray-200 hover:border-blue-300 overflow-hidden"
                            >
                                <div className="p-5 space-y-4">
                                    <div className="flex justify-between items-start">
                                        <div>
                                            <h3 className="font-bold text-lg text-gray-800 group-hover:text-blue-700 transition-colors">
                                                {jobId}
                                            </h3>
                                            <p className="text-sm text-gray-500 font-medium truncate max-w-[180px]" title={client}>
                                                {client}
                                            </p>
                                        </div>
                                        <Badge variant="secondary" className="bg-blue-50 text-blue-700 hover:bg-blue-100">
                                            {count} Units
                                        </Badge>
                                    </div>

                                    <div className="space-y-2 pt-2 border-t border-gray-100">
                                        <div className="flex items-center text-sm text-gray-600">
                                            <Calendar className="w-4 h-4 mr-2 text-gray-400" />
                                            <span>Last Test: {lastTestDate}</span>
                                        </div>
                                        <div className="flex items-center text-sm text-gray-600">
                                            <LayoutGrid className="w-4 h-4 mr-2 text-gray-400" />
                                            <span>Total Qty: {orderData.quantity || 'N/A'}</span>
                                        </div>
                                    </div>

                                    <div className="pt-2 flex items-center justify-end border-t border-gray-100">
                                        <button
                                            className="text-xs font-semibold text-blue-600 flex items-center hover:translate-x-1 transition-transform"
                                            onClick={() => setSelectedJobId(jobId)}
                                        >
                                            View Transformers <ChevronRight className="w-3 h-3 ml-1" />
                                        </button>
                                    </div>
                                </div>
                            </Card>
                        );
                    })}
                </div>
            )}
        </div>
    );

}
