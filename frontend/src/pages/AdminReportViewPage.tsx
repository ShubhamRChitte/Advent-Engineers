import { formatDate, formatTime } from '@/utils/formatDate';
import { useCallback, useEffect, useState, useRef, useMemo } from 'react';
import {coreReportLayout} from '../utils/coreReportLayout';
import axios from '@/utils/axiosConfig';
import { useReactToPrint } from 'react-to-print';
import { Card } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Printer, ArrowLeft, Loader2, Database } from 'lucide-react';
import { PTFinalPrintableReport } from '../components/tester/PTFinalPrintableReport';
import { PrintableCoreReport } from '../components/reports/PrintableCoreReport';
import { SecondaryReportView } from '../components/tester/SecondaryReportView';
import { UnifiedCTReport } from '../components/tester/reports/UnifiedCTReport';
import { coreReportIssues } from '../utils/reportValidation';
import '../styles/reportViewer.css';

function coreSheetOverflows(root: HTMLElement) {
    return Array.from(root.querySelectorAll<HTMLElement>('.ucr-report-canvas-page')).some(page => {
        const table = page.querySelector('table');
        const signature = page.querySelector('.ucr-sig-line');
        const clippedCell = Array.from(page.querySelectorAll<HTMLElement>('td, th')).some(cell => cell.scrollWidth > cell.clientWidth + 2 || cell.scrollHeight > cell.clientHeight + 2);
        return clippedCell || page.scrollHeight > page.clientHeight + 2 || page.scrollWidth > page.clientWidth + 2 ||
            (!!table && !!signature && table.getBoundingClientRect().bottom > signature.getBoundingClientRect().top - 8);
    });
}

export function AdminReportViewPage() {
    const reportId = window.location.pathname.split('/').pop() || '';
    const testType = new URLSearchParams(window.location.search).get('type') || 'core';
    const isOrderCoreReport = testType === 'core' && new URLSearchParams(window.location.search).get('scope') === 'order';
    const stageLabels: Record<string, string> = {core: 'Core Testing', secondary: 'After Secondary', primary: 'After Primary', final: 'CT Final Test', heating: 'Heating', pt: 'PT Final Testing', all: 'Full Report'};
    const [transformer, setTransformer] = useState<any>(null);
    const [order, setOrder] = useState<any>(null);
    const [unifiedReport, setUnifiedReport] = useState<any>(null);
    const [selectedCoreIndex, setSelectedCoreIndex] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [printError, setPrintError] = useState('');
    const [printing, setPrinting] = useState(false);
    const [contentReady, setContentReady] = useState(false);
    const [contentIssue, setContentIssue] = useState('');
    const request = useRef<AbortController | null>(null);
    const printRef = useRef<HTMLDivElement>(null);
    const [replacementPlacement, setReplacementPlacement] = useState<'append' | 'separate'>('append');
    const coreLayout = useMemo(() => coreReportLayout(unifiedReport, replacementPlacement), [unifiedReport, replacementPlacement]);
    const selectedCore = coreLayout.groups[selectedCoreIndex] || null;
    const selectedReplacements = (unifiedReport?.coreReplacements || []).filter((item: any) => String(item.coreType).toLowerCase() === String(selectedCore?.coreType).toLowerCase());
    const selectedSeparateIds = coreLayout.separateReplacementIds.filter(id => selectedReplacements.some((item: any) => item.newCoreId === id));
    const coreIssues = testType === 'core' ? coreReportIssues(selectedCore) : [];

    const fetchData = useCallback(async () => {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        setLoading(true);
        setError(null);
        setPrintError('');
        setContentReady(false);
        setContentIssue('');
        setTransformer(null);
        setOrder(null);
        setUnifiedReport(null);
        setSelectedCoreIndex(0);
        try {
            if (!reportId || !['core', 'secondary', 'primary', 'final', 'heating', 'pt', 'all'].includes(testType)) throw new Error('This report link is invalid.');
            const config = {withCredentials: true, signal: controller.signal};
            if (isOrderCoreReport) {
                const coreRes = await axios.get('/core-tests/report/' + encodeURIComponent(reportId), config);
                if (coreRes.data?.jobId !== reportId || !Array.isArray(coreRes.data.reportData)) throw new Error('The saved core report is unavailable or belongs to a different order.');
                if (controller.signal.aborted) return;
                setOrder(coreRes.data);
                setUnifiedReport(coreRes.data);
                return;
            }
            const res = await axios.get('/reports/' + encodeURIComponent(reportId), {...config, params: {stage: testType}});
            const record = res.data?.success && res.data?.data;
            if (!record || ![record._id, record.id, record.uniqueId].includes(reportId)) throw new Error('The returned report does not match the requested transformer.');
            const orderData = record.orderId;
            if (!orderData || typeof orderData !== 'object' || !orderData.jobId) throw new Error('The order details for this report are unavailable.');
            const normalized = {
                ...record,
                clientName: orderData.clientName,
                jobId: orderData.jobId,
                voltageRating: orderData.voltageRating,
                stc: orderData.stc,
                burden: orderData.burden,
                ratedPrimaryCurrent: orderData.ratedPrimaryCurrent,
                ratedSecondaryCurrent: orderData.ratedSecondaryCurrent,
                name: record.name || orderData.transformerName,
                rating: record.rating || (Array.isArray(orderData.ratio) ? orderData.ratio.join('/') : orderData.ratio),
                voltageClass: record.voltageClass || (orderData.nominalSystemVoltage ? orderData.nominalSystemVoltage + 'kV' : ''),
                ratios: record.ratios || (Array.isArray(orderData.ratio) ? orderData.ratio : [orderData.ratio].filter(Boolean))
            };
            let coreReport = null;
            if (testType === 'core') {
                const coreRes = await axios.get('/core-tests/report/' + encodeURIComponent(orderData.jobId), config);
                if (coreRes.data?.jobId !== orderData.jobId || !Array.isArray(coreRes.data.reportData)) throw new Error('The saved core report is unavailable or belongs to a different order.');
                coreReport = coreRes.data;
            }
            if (controller.signal.aborted) return;
            setOrder(orderData);
            setUnifiedReport(coreReport);
            setTransformer(normalized);
        } catch (err: any) {
            if (!controller.signal.aborted) setError(err.response?.data?.error || err.response?.data?.message || err.message || 'Failed to load report data.');
        } finally {
            if (!controller.signal.aborted) setLoading(false);
        }
    }, [reportId, testType, isOrderCoreReport]);

    useEffect(() => {
        void fetchData();
        return () => request.current?.abort();
    }, [fetchData]);

    useEffect(() => {
        const content = printRef.current;
        if (!content || loading || error) { setContentReady(false); return; }
        const update = () => {
            const busy = !!content.querySelector('[role="alert"], [role="status"], [data-report-error]');
            const missing = Array.from(content.querySelectorAll('td')).some(cell => /^(?:Not recorded|Loading\.{3}|NaN|[+-]?Infinity)$/i.test(cell.textContent?.trim() || ''));
            const overflow = coreSheetOverflows(content);
            setContentReady(!busy && !overflow);
            setContentIssue(overflow ? 'Some report content does not fit the A4 sheet. Printing is unavailable to prevent clipped readings.' : missing ? 'Some saved readings are missing or invalid. You can still print this report as shown for review.' : '');
        };
        update();
        const observer = new MutationObserver(update);
        observer.observe(content, {childList: true, characterData: true, subtree: true});
        return () => observer.disconnect();
    }, [loading, error, testType, selectedCoreIndex, replacementPlacement]);

    const hasSavedStageData = (() => {
        if (testType === 'core') return !!selectedCore;
        if (!transformer) return false;
        if (testType === 'heating') return !!(transformer.testHistory?.heating_test || transformer.heatingRecordFromCollection || transformer.processHistory?.ptHeatingRecord?.length || transformer.processHistory?.heatingRecord?.length);
        const stage = testType === 'all' ? (order?.transformerType === 'PT' ? 'pt' : 'final') : testType;
        const history = transformer.testHistory?.[stage + '_test'];
        return !!history && Object.entries(history).some(([key, value]) => !['status', 'tester', 'reportDate', 'isApproved', 'approved', 'timestamp', 'startTime', 'endTime'].includes(key) && (Array.isArray(value) ? value.length > 0 : value != null && value !== ''));
    })();
    const canPrint = !loading && !error && contentReady && hasSavedStageData;
    const handlePrint = useReactToPrint({
        contentRef: printRef,
        documentTitle: 'Advent-' + (transformer?.uniqueId || reportId) + '-' + testType,
        onBeforePrint: async () => {
            setPrintError('');
            if (!canPrint || !printRef.current || printRef.current.querySelector('[role="alert"], [role="status"]')) throw new Error('The report is not ready to print.');
            setPrinting(true);
            await document.fonts.ready;
            await Promise.all(Array.from(printRef.current.querySelectorAll('img')).map(img => img.complete && img.naturalWidth > 0 ? Promise.resolve() : img.decode()));
            if (coreSheetOverflows(printRef.current)) throw new Error('The report content does not fit the A4 sheet. Please review the saved values before printing.');
        },
        onAfterPrint: () => setPrinting(false),
        onPrintError: (_location, error) => { setPrinting(false); setPrintError(error.message || 'Unable to prepare the report for printing. Please retry after it has fully loaded.'); }
    });

    const handleBack = () => {
        const from = new URLSearchParams(window.location.search).get('from');
        if (from) {
            try {
                const destination = new URL(from, window.location.origin);
                if (destination.origin === window.location.origin && !destination.pathname.startsWith('/admin/report/')) {
                    window.location.assign(destination.href);
                    return;
                }
            } catch {}
        }
        if (window.history.length > 1) window.history.back();
        else window.location.assign('/');
    };

    const selectCore = (index: number) => {
        setSelectedCoreIndex(index);
        setContentReady(false);
        setPrintError('');
        document.querySelector('main')?.scrollTo({top: 0, behavior: 'auto'});
    };

    const renderCoreReport = () => {
        const cores = coreLayout.groups;
        if (!cores.length) return <div role="alert" className="p-12 text-center">No saved core reports are available for this order.</div>;
        return (
            <div className="report-detail-layout">
                <div role="tablist" aria-label="Core report types" className="report-detail-tabs no-print">
                    {cores.map((core: any, index: number) => (
                        <button type="button" role="tab" key={index} id={'core-report-tab-' + index} aria-selected={selectedCoreIndex === index} aria-controls="core-report-panel" tabIndex={selectedCoreIndex === index ? 0 : -1} className="report-detail-tab" onClick={() => selectCore(index)} onKeyDown={event => {
                            const next = event.key === 'ArrowRight' ? (index + 1) % cores.length : event.key === 'ArrowLeft' ? (index + cores.length - 1) % cores.length : event.key === 'Home' ? 0 : event.key === 'End' ? cores.length - 1 : null;
                            if (next !== null) { event.preventDefault(); selectCore(next); document.getElementById('core-report-tab-' + next)?.focus(); }
                        }}>
                            {core.coreType || 'Core'} Test{cores.filter((item: any) => item.coreType === core.coreType).length > 1 ? ' ' + (cores.slice(0, index + 1).filter((item: any) => item.coreType === core.coreType).length) : ''}
                        </button>
                    ))}
                </div>
                {coreIssues.length > 0 && <div role="alert" className="report-detail-warning no-print">
                    <p>Some saved report values are missing or inconsistent. You can still print this report as shown for review.</p>
                    <ul>{coreIssues.map(issue => <li key={issue}>{issue}</li>)}</ul>
                </div>}
                {selectedReplacements.length > 0 && <div className="report-detail-warning no-print" role="note" aria-label="Recorded core replacements">
                    <p>This current report includes recorded core replacements. Each replacement uses its own saved Core Testing values.</p>
                    <ul>{selectedReplacements.map((item: any) => <li key={item.coreType + item.newCoreId}>
                        {item.coreType}: {item.oldCoreId ? `${item.oldCoreId} replaced by ${item.newCoreId}` : `${item.newCoreId} is a reserved replacement row; the original core link was not recorded`}{item.uniqueId ? ` (${item.uniqueId})` : ''}.
                    </li>)}</ul>
                    <label className="report-replacement-layout">Replacement row placement
                        <select aria-label="Replacement row placement" value={replacementPlacement} onChange={event => {
                            const placement = event.target.value as 'append' | 'separate';
                            const next = coreReportLayout(unifiedReport, placement).groups;
                            setReplacementPlacement(placement);
                            selectCore(Math.max(0, next.findIndex((core: any) => core.coreType === selectedCore?.coreType)));
                        }}>
                            <option value="append">Append to next empty row; new page when full</option>
                            <option value="separate">Keep replacement cores on separate sheets</option>
                        </select>
                    </label>
                    {replacementPlacement === 'append' && selectedSeparateIds.length > 0 && <p>{selectedSeparateIds.join(', ')} remain on separate sheets because their test specifications or tester differ or are incomplete.</p>}
                </div>}
                <div role="tabpanel" id="core-report-panel" aria-labelledby={'core-report-tab-' + selectedCoreIndex} className="report-detail-content">
                    <div ref={printRef}><PrintableCoreReport key={selectedCoreIndex} order={unifiedReport} coreData={selectedCore} /></div>
                </div>
            </div>
        );
    };

    const renderHeatingReport = () => {
        const heatingRecord = 
            transformer?.testHistory?.heating_test || 
            transformer?.heatingRecordFromCollection || 
            transformer?.processHistory?.ptHeatingRecord?.[0] ||
            transformer?.processHistory?.heatingRecord?.[0];
        
        if (!heatingRecord) {
            return (
                <div role="alert" className="p-12 text-center text-gray-500 bg-white rounded-lg shadow-sm border border-dashed border-gray-300">
                    <Database className="w-12 h-12 text-gray-200 mx-auto mb-4" />
                    <h3 className="text-lg font-semibold text-gray-800 mb-1">Heating Test Not Available</h3>
                    <p>No heating process data found for this transformer.</p>
                </div>
            );
        }

        const formatDateTimeStr = (isoStr: string) => {
            if (!isoStr) return "-";
            const date = new Date(isoStr);
            // We use 'en-GB' for DD/MM/YYYY format and 24h time
            return formatDate(date) + ' ' + formatTime(date);
        };

        const voltage = transformer.orderId?.nominalSystemVoltage || order?.nominalSystemVoltage || "";
        const type = transformer.orderId?.transformerType || order?.transformerType || "CT";
        const titleSuffix = voltage ? ` [${voltage}KV ${type}]` : "";

        return (
            <div id="print-section" className="bg-white p-8 min-h-[297mm] print:p-0">
                {/* Header Information */}
                <div className="border-b-2 border-black pb-6 mb-8">
                    <div className="flex justify-between items-start mb-6">
                        <div>
                            <h1 className="text-3xl font-bold text-gray-900 mb-1 tracking-tight">HEATING RECORD{titleSuffix}</h1>
                            <p className="text-gray-500 font-medium italic">
                                {type === 'PT' ? "Potential Transformer Process Record" : "Toroidal Transformer Process Record"}
                            </p>
                        </div>
                        <div className="text-right space-y-1">
                            <div className="flex justify-end gap-3 text-sm">
                                <span className="font-bold text-gray-500 uppercase">Client Name:</span>
                                <span className="font-semibold">{transformer.clientName || transformer.orderId?.clientName || "N/A"}</span>
                            </div>
                            <div className="flex justify-end gap-3 text-sm">
                                <span className="font-bold text-gray-500 uppercase">Job ID:</span>
                                <span className="font-semibold">{transformer.jobId || "N/A"}</span>
                            </div>
                            <div className="flex justify-end gap-3 text-sm">
                                <span className="font-bold text-gray-500 uppercase">Serial No:</span>
                                <span className="font-semibold">{heatingRecord.serialNumber || transformer.uniqueId || "N/A"}</span>
                            </div>
                            <div className="flex justify-end gap-3 text-sm">
                                <span className="font-bold text-gray-500 uppercase">Report Date:</span>
                                <span className="font-semibold">{formatDate(new Date(heatingRecord.reportDate || transformer.updatedAt))}</span>
                            </div>
                        </div>
                    </div>


                </div>

                {/* Process Table */}
                <table className="w-full border-collapse border-2 border-black text-sm">
                    <thead>
                        <tr className="bg-gray-50">
                            <th className="border border-black p-3 font-bold text-left w-[25%] uppercase tracking-wider">Process</th>
                            <th className="border border-black p-3 font-bold text-center w-[12%] uppercase tracking-wider">Duration</th>
                            <th className="border border-black p-3 font-bold text-center w-[25%] uppercase tracking-wider">Start Date & Time</th>
                            <th className="border border-black p-3 font-bold text-center w-[25%] uppercase tracking-wider">Completion Date & Time</th>
                        </tr>
                    </thead>
                    <tbody>
                        {heatingRecord.processSteps?.map((step: any, idx: number) => (
                            <tr key={idx} className="hover:bg-gray-50 transition-colors">
                                <td className="border border-black p-3 font-semibold text-gray-800">{step.process || "-"}</td>
                                <td className="border border-black p-3 font-medium text-center text-gray-600">{step.duration || "-"}</td>
                                <td className="border border-black p-3 font-medium text-center text-gray-700">{formatDateTimeStr(step.startDateTime)}</td>
                                <td className="border border-black p-3 font-medium text-center text-gray-700">{formatDateTimeStr(step.completionDateTime)}</td>
                            </tr>
                        ))}
                        {(!heatingRecord.processSteps || heatingRecord.processSteps.length === 0) && (
                            <tr>
                                <td colSpan={4} className="border border-black p-8 text-center text-gray-400 italic">No process steps recorded.</td>
                            </tr>
                        )}
                    </tbody>
                </table>

                {/* Signatures */}
                <div className="mt-16 flex justify-between px-10">
                    <div className="text-center pt-2 border-t border-gray-300 w-48">
                        <span className="text-[11px] font-bold text-gray-400 uppercase">Tested By</span>
                        <p className="font-semibold text-gray-800 mt-1">{heatingRecord.preparedBy || "N/A"}</p>
                    </div>
                </div>
            </div>
        );
    };


    const renderAllReports = () => {
        const orderData = order || transformer?.orderId;
        const isPT = transformer?.currentStage === 'pt' || transformer?.testHistory?.pt_test || orderData?.transformerType === 'PT';
        
        if (isPT) {
            const cores = orderData?.coreDetails || orderData?.coreConfigs || [];
            let countMetering = 0;
            let countProtection = 0;
            let countPS = 0;
            const coresList: string[] = [];
            cores.forEach((core: any) => {
                const type = typeof core === 'string' ? core : core.coreType;
                if (type?.toLowerCase() === 'metering') {
                    countMetering++;
                    const coreId = countMetering > 1 ? `metering${countMetering}` : 'metering';
                    coresList.push(coreId);
                }
                if (type?.toLowerCase() === 'protection') {
                    countProtection++;
                    const coreId = `protection${countProtection}`;
                    coresList.push(coreId);
                }
                if (type?.toLowerCase() === 'ps') {
                    countPS++;
                    const coreId = `ps${countPS}`;
                    coresList.push(coreId);
                }
            });

            // Identical wrapper structure to PTTestingReport — printRef is passed into
            // PTFinalPrintableReport which sets it on its own root div.pt-report-wrapper.
            // The no-print-scroll/print-container wrappers are intentionally OUTSIDE the
            // printRef scope, matching how PTTestingReport works.
            return (
                <div className="w-full overflow-x-auto bg-gray-50 py-4 flex justify-start md:justify-center no-print-scroll">
                    <div className="print-container w-[210mm] min-w-[210mm] print:w-full print:min-w-0 print:max-w-full">
                        <PTFinalPrintableReport
                            printRef={printRef}
                            order={orderData}
                            transformer={transformer}
                            reportData={transformer?.testHistory?.pt_test || {}}
                            pretestData={transformer?.testHistory?.pt_test?.preTesting || {}}
                            activeCores={coresList}
                            user={null}
                            isReadOnly={true}
                        />
                    </div>
                </div>
            );
        }

        // CT full report — wrap in printRef so the print button captures this element.
        return <div ref={printRef}><UnifiedCTReport transformer={transformer} order={orderData} /></div>;
    };

    const renderContent = () => {
        const currentTransformer = transformer;
        
        switch (testType) {
            // ref={printRef} lives on each case's innermost content element.
            // For 'pt', PTFinalPrintableReport manages the ref internally (same as PTTestingReport).
            case 'core':
                return (
                    <>{renderCoreReport()}</>
                );
            case 'secondary':
            case 'primary':
            case 'final':
                return (
                    <div className="report-detail-layout">
                        <div ref={printRef} className="report-detail-stage">
                            <SecondaryReportView
                                transformer={currentTransformer}
                                stage={testType as 'secondary' | 'primary' | 'final'}
                                onBack={handleBack}
                            />
                        </div>
                    </div>
                );
            case 'heating':
                return (
                    <div ref={printRef} className="max-w-[1000px] mx-auto mt-6 print:mt-0 print:max-w-none">
                        <Card className="p-0 overflow-hidden shadow-xl border-none print:shadow-none print:border-none print:p-0 bg-white">
                            {renderHeatingReport()}
                        </Card>
                    </div>
                );
            case 'pt':
                // printRef flows through to PTFinalPrintableReport which sets it on its own
                // root div.pt-report-wrapper — identical to how PTTestingReport works.
                return <>{renderAllReports()}</>;
            case 'all':
                // For PT: PTFinalPrintableReport manages printRef internally.
                // For CT: renderAllReports() wraps UnifiedCTReport in a ref={printRef} div.
                return <div className="max-w-6xl mx-auto">{renderAllReports()}</div>;
            default:
                return <div className="p-12 text-center text-red-500">Unknown Report Type</div>;
        }
    };

    if (loading) {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50">
                <Loader2 className="w-12 h-12 animate-spin text-blue-600 mb-4" />
                <p className="text-lg font-medium text-gray-700">Generating Full-Screen Report...</p>
            </div>
        );
    }

    if (error || (!transformer && !(isOrderCoreReport && order))) {
        return (
            <div className="min-h-screen p-12 bg-gray-50 flex flex-col items-center justify-center">
                <Card className="p-8 max-w-md w-full border-red-200">
                    <h2 className="text-red-600 flex items-center gap-2 mb-4">
                        <ArrowLeft className="w-5 h-5" />
                        Error Loading Report
                    </h2>
                    <p role="alert" className="text-gray-700 border-l-4 border-red-500 pl-4 mb-6">{error || "Report context is missing."}</p>
                    <Button className="w-full mb-4" onClick={() => void fetchData()}>Retry</Button>
                    <Button className="w-full" variant="outline" onClick={handleBack}>
                        Go Back
                    </Button>
                </Card>
            </div>
        );
    }

    return (
        <div className="report-detail-page">
            {/* Top Toolbar (Matches screenshots exactly) */}
            <header className="report-detail-header no-print">
                <div className="report-detail-toolbar">
                    <div className="flex items-center gap-4">
                        <Button 
                            variant="ghost" 
                            size="sm" 
                            onClick={handleBack} 
                            className="text-gray-500 hover:text-gray-900"
                        >
                            <ArrowLeft className="w-4 h-4 mr-2" />
                            Back
                        </Button>
                        <div className="h-6 w-px bg-gray-300 mx-2" />
                        <h1 className="text-lg font-semibold text-gray-900 tracking-tight">
                            Detailed Reports: {order?.jobId || transformer?.jobId || transformer?.orderId?.jobId || 'N/A'}
                        </h1>
                        <p className="report-detail-context">{isOrderCoreReport ? 'Order-level report' : transformer?.uniqueId} / {stageLabels[testType]}</p>
                    </div>
                    
                    <div className="flex items-center gap-3">
                        <Button 
                            variant="default" 
                            size="sm"
                            className="bg-[#003a70] hover:bg-[#002850] text-white gap-2 font-medium"
                            disabled={!canPrint || printing}
                            onClick={() => handlePrint()}
                        >
                            <Printer className="w-4 h-4" />
                            {printing ? 'Preparing PDF...' : 'Download PDF'}
                        </Button>
                    </div>
                </div>
            </header>

            {printError && <p role="alert" className="report-detail-warning no-print">{printError}</p>}
            {contentIssue && <p role="alert" className="report-detail-warning no-print">{contentIssue}</p>}
            {/* Main Report Container */}
            <main className="report-detail-main">
                <div className="report-detail-inner">
                    {/* No ref={printRef} here — each report case places its own ref on the
                        correct innermost element. For PT, PTFinalPrintableReport manages
                        the ref internally, identical to PTTestingReport's architecture. */}
                    <div id="printable-report" className="report-detail-layout">
                        {renderContent()}
                    </div>
                </div>
            </main>

            {/* Removed redundant inline print styles that conflict with UnifiedCoreReport.css */}
        </div>
    );
}
