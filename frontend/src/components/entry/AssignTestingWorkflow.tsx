import { LoadState } from '../common/LoadState';
import { useState, useEffect } from 'react';
import axios from '@/utils/axiosConfig';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  TestTube,
  Zap,
  Activity,
  ClipboardCheck,
  User,
  Award,
  CheckCircle2,
  Users,
  Sparkles,
  ArrowLeft,
  ArrowRight,
  X,
} from 'lucide-react';

interface Worker {
  id: string;
  name: string;
  workerId: string;
  skillCategories: string[];
  currentWorkload: number;
  status: 'Available' | 'Busy' | 'Break';
  experienceLevel: 'Junior' | 'Mid-Level' | 'Senior' | 'Expert';
}

interface WorkerAssignment {
  worker: Worker;
  transformerCount: number;
}

interface TestAssignment {
  testType: string;
  workers: WorkerAssignment[];
}

interface AssignTestingWorkflowProps {
  orderData: any;
  onComplete: (assignments: TestAssignment[]) => void;
  initialAssignments?: TestAssignment[];
  onDraftChange?: (assignments: TestAssignment[]) => void;
  onBack: () => void;
}

export function AssignTestingWorkflow({ orderData, onComplete, onBack, initialAssignments = [], onDraftChange }: AssignTestingWorkflowProps) {
  const [currentTestIndex, setCurrentTestIndex] = useState(0);
  const [testAssignments, setTestAssignments] = useState<TestAssignment[]>(initialAssignments.filter(a => (orderData?.transformerType === 'PT' ? ['PT Pretest', 'PT Test'] : ['Core Test', 'After Secondary Test', 'After Primary Test', 'Final Test']).includes(a.testType)));
  const [selectedWorkers, setSelectedWorkers] = useState<Worker[]>([]);
  const [workerCounts, setWorkerCounts] = useState<{ [workerId: string]: string }>({});
  const [distributionMode, setDistributionMode] = useState<'manual' | 'auto'>('manual');
  const [allWorkers, setAllWorkers] = useState<Worker[]>([]);
  const [loadingTesters, setLoadingTesters] = useState(true);
  const [loadError, setLoadError] = useState(false), [loadAttempt, setLoadAttempt] = useState(0);

  // Handle both flat structure (Entry Operator) and nested structure (Admin)
  const quantity = orderData.quantity
    ? (typeof orderData.quantity === 'string' ? parseInt(orderData.quantity) : orderData.quantity)
    : (orderData.transformer?.quantity ? parseInt(orderData.transformer.quantity) : 1);

  useEffect(() => {
    const fetchTesters = async () => {
      setLoadingTesters(true); setLoadError(false);
      try {
        const response = await axios.get('/auth/testers');
        if (response.data.success) {
          const mappedWorkers: Worker[] = response.data.users.map((user: any) => {
            const userDepts = Array.isArray(user.departments) && user.departments.length > 0
              ? user.departments
              : (Array.isArray(user.department) ? user.department : [user.department].filter(Boolean));

            const skillCategories = userDepts.map((d: string) => {
              switch (d) {
                case 'Core Test': return 'Core Test';
                case 'Secondary Test': return 'After Secondary Test';
                case 'Primary Test': return 'After Primary Test';
                case 'Final Test': return 'Final Test';
                case 'PT Test': return 'PT Test';
                case 'PT Pretest': return 'PT Pretest';
                default: return d;
              }
            });

            // Map Designation to Experience Level
            let level: 'Junior' | 'Mid-Level' | 'Senior' | 'Expert' = 'Mid-Level';
            const des = (user.designation || '').toLowerCase();
            if (des.includes('senior')) level = 'Senior';
            else if (des.includes('junior') || des.includes('trainee')) level = 'Junior';
            else if (des.includes('expert') || des.includes('lead') || des.includes('manager')) level = 'Expert';

            return {
              id: user._id,
              name: user.fullName,
              workerId: user.employeeId,
              skillCategories: skillCategories,
              currentWorkload: 0,
              status: 'Available',
              experienceLevel: level
            };
          });
          setAllWorkers(mappedWorkers);
        }
      } catch (error) {
        setLoadError(true);
        console.error("Error fetching testers:", error);
      } finally {
        setLoadingTesters(false);
      }
    };
    fetchTesters();
  }, [loadAttempt]);

  const testTypes = orderData?.transformerType === 'PT'
    ? [
      { id: 'pt-pretest', name: 'PT Pretest', icon: Zap, color: 'indigo' },
      { id: 'pt-test', name: 'PT Test', icon: Zap, color: 'purple' }
    ]
    : [
      { id: 'core-test', name: 'Core Test', icon: TestTube, color: 'blue' },
      { id: 'after-secondary', name: 'After Secondary Test', icon: Zap, color: 'purple' },
      { id: 'after-primary', name: 'After Primary Test', icon: Activity, color: 'orange' },
      { id: 'final-test', name: 'Final Test', icon: ClipboardCheck, color: 'green' },
    ];

  const getTestDisplayLabel = (name: string) => {
    if (name === 'PT Pretest') return 'PT Pretesting';
    if (name === 'PT Test') return 'PT Final Testing';
    return name;
  };

  const currentTest = testTypes[currentTestIndex] || testTypes[0] || { id: 'fallback', name: 'Unknown', icon: Zap, color: 'gray' };

  // Pre-populate assignments if they exist in orderData (e.g. during edit)
  useEffect(() => {
    if (allWorkers.length === 0) return;
    const currentTest = testTypes[currentTestIndex];
    if (!currentTest) return;

    const stageEnumMap: Record<string, string> = {
      'pt-pretest': 'pt_pretest',
      'pt-test': 'pt',
      'core-test': 'core',
      'after-secondary': 'secondary',
      'after-primary': 'primary',
      'final-test': 'final'
    };
    const targetStage = stageEnumMap[currentTest.id];
    const saved = testAssignments.find(a => a.testType === currentTest.name);
    if (saved) {
      setSelectedWorkers(saved.workers.map(a => a.worker));
      setWorkerCounts(Object.fromEntries(saved.workers.map(a => [a.worker.id, String(a.transformerCount)])));
      return;
    }

    const stageAssigns = orderData?.assignments?.filter((a: any) => a.stage === targetStage) || [];

    if (stageAssigns.length > 0) {
      const initialSelected: Worker[] = [];
      const initialCounts: { [workerId: string]: string } = {};

      stageAssigns.forEach((assign: any) => {
        const matchedWorker = allWorkers.find(w => w.name === assign.testerName);
        const workerObj = matchedWorker || {
          id: assign.testerName,
          name: assign.testerName,
          workerId: "N/A",
          skillCategories: [currentTest.name],
          currentWorkload: 0,
          status: 'Available' as const,
          experienceLevel: 'Mid-Level' as const
        };

        initialSelected.push(workerObj);
        const fromVal = assign.unitRange?.from ? parseInt(assign.unitRange.from) : 1;
        const toVal = assign.unitRange?.to ? parseInt(assign.unitRange.to) : quantity;
        initialCounts[workerObj.id] = (toVal - fromVal + 1).toString();
      });

      setSelectedWorkers(initialSelected);
      setWorkerCounts(initialCounts);
    } else {
      setSelectedWorkers([]);
      setWorkerCounts({});
    }
  }, [currentTestIndex, allWorkers, orderData, quantity]);



  const stageEnumMap: Record<string, string> = {
    'pt-pretest': 'pt_pretest',
    'pt-test': 'pt',
    'core-test': 'core',
    'after-secondary': 'secondary',
    'after-primary': 'primary',
    'final-test': 'final'
  };
  const targetStage = currentTest?.id ? stageEnumMap[currentTest.id] : undefined;
  const isQuantityChanged = orderData?.originalQuantity !== undefined && quantity !== orderData.originalQuantity;
  const isStageFullyCompleted = targetStage ? orderData?.completionStages?.[targetStage] === true && !isQuantityChanged : false;

  const availableWorkers = allWorkers.filter((worker) => {
    if (!worker.skillCategories || worker.skillCategories.length === 0) return true;
    return worker.skillCategories.some(sc => {
      if (!sc) return false;
      const normalizedCategory = sc.toLowerCase().replace(/^(after\s+)/, '').replace(/\s+test(ing)?$/, '').trim();
      const normalizedTestName = (currentTest.name || '').toLowerCase().replace(/^(after\s+)/, '').replace(/\s+test(ing)?$/, '').trim();
      const normalizedTestId = (currentTest.id || '').toLowerCase().replace(/^(after-)/, '').replace(/(-test|ing)$/, '').trim();
      return (
        normalizedCategory === normalizedTestName ||
        normalizedCategory === normalizedTestId ||
        sc.toLowerCase().includes(normalizedTestName) ||
        currentTest.name.toLowerCase().includes(sc.toLowerCase())
      );
    });
  });

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'Available': return 'bg-green-100 text-green-700 border-green-300';
      case 'Busy': return 'bg-red-100 text-red-700 border-red-300';
      case 'Break': return 'bg-yellow-100 text-yellow-700 border-yellow-300';
      default: return 'bg-gray-100 text-gray-700 border-gray-300';
    }
  };

  const getExperienceColor = (level: string) => {
    switch (level) {
      case 'Expert': return 'bg-purple-100 text-purple-700';
      case 'Senior': return 'bg-blue-100 text-blue-700';
      case 'Mid-Level': return 'bg-green-100 text-green-700';
      case 'Junior': return 'bg-gray-100 text-gray-700';
      default: return 'bg-gray-100 text-gray-700';
    }
  };

  const toggleWorkerSelection = (worker: Worker) => {
    if (isStageFullyCompleted) return;
    if (selectedWorkers.find(w => w.id === worker.id)) {
      setSelectedWorkers(selectedWorkers.filter(w => w.id !== worker.id));
      const newCounts = { ...workerCounts };
      delete newCounts[worker.id];
      setWorkerCounts(newCounts);
    } else {
      setSelectedWorkers([...selectedWorkers, worker]);
    }
  };

  const handleAutoDistribute = () => {
    if (selectedWorkers.length === 0 || isStageFullyCompleted) return;

    const perWorker = Math.floor(quantity / selectedWorkers.length);
    const remainder = quantity % selectedWorkers.length;

    const newCounts: { [workerId: string]: string } = {};
    selectedWorkers.forEach((worker, index) => {
      newCounts[worker.id] = (perWorker + (index < remainder ? 1 : 0)).toString();
    });
    setWorkerCounts(newCounts);
    setDistributionMode('auto');
  };

  const getTotalAssigned = () => {
    return Object.values(workerCounts).reduce((sum, count) => sum + (parseInt(count) || 0), 0);
  };

  const getDraftAssignments = (): TestAssignment[] => [
    ...testAssignments.filter(a => a.testType !== currentTest.name),
    { testType: currentTest.name, workers: selectedWorkers.map(worker => ({ worker, transformerCount: parseInt(workerCounts[worker.id] || '0') || 0 })) }
  ];

  const handleNextTest = () => {
    const updatedAssignments = getDraftAssignments();
    onDraftChange?.(updatedAssignments);
    setTestAssignments(updatedAssignments);

    if (currentTestIndex < testTypes.length - 1) {
      // Move to next test
      setCurrentTestIndex(currentTestIndex + 1);
      setSelectedWorkers([]);
      setWorkerCounts({});
      setDistributionMode('manual');
    } else {
      // All tests assigned, complete the workflow
      onComplete(updatedAssignments);
    }
  };

  const isAssignmentValid = () => {
    return selectedWorkers.length > 0 && getTotalAssigned() === quantity;
  };

  if (loadError) return <LoadState error onRetry={() => setLoadAttempt(value => value + 1)} subject="available testers" />;
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="outline" size="sm" onClick={() => { onDraftChange?.(getDraftAssignments()); onBack(); }} className="gap-2">
          <ArrowLeft className="w-4 h-4" />
          Back to Order Form
        </Button>
      </div>

      <div>
        <h2>Assign Testing - Worker Assignment</h2>
        <p className="text-gray-500 mt-1">
          Assign workers for each testing phase ({currentTestIndex + 1} of {testTypes.length})
        </p>
      </div>

      {/* Progress Bar */}
      <Card className="p-4">
        <div className="flex items-center justify-between mb-3">
          {testTypes.map((test, index) => {
            const Icon = test.icon;
            const isCompleted = index < currentTestIndex;
            const isCurrent = index === currentTestIndex;

            return (
              <div key={test.id} className="flex items-center flex-1">
                <div className={`flex items-center gap-2 flex-1 ${index !== 0 ? 'ml-2' : ''}`}>
                  {index !== 0 && (
                    <div className={`flex-1 h-1 ${isCompleted ? 'bg-green-500' : 'bg-gray-200'}`} />
                  )}
                  <div className={`flex items-center gap-2 ${isCurrent ? 'scale-110' : ''} transition-transform`}>
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center ${isCompleted
                        ? 'bg-green-500 text-white'
                        : isCurrent
                          ? `bg-${test.color}-500 text-white`
                          : 'bg-gray-200 text-gray-400'
                        }`}
                    >
                      {isCompleted ? <CheckCircle2 className="w-5 h-5" /> : <Icon className="w-5 h-5" />}
                    </div>
                    <span className={`text-sm ${isCurrent ? 'font-medium' : 'text-gray-500'}`}>
                      {getTestDisplayLabel(test.name)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column - Worker Selection */}
        <div className="lg:col-span-2 space-y-6">
          {/* Current Test Card */}
          <Card className={`p-6 bg-${currentTest.color}-50 border-2 border-${currentTest.color}-300`}>
            <div className="flex items-center gap-4">
              {(() => {
                const Icon = currentTest.icon;
                return <Icon className={`w-12 h-12 text-${currentTest.color}-600`} />;
              })()}
              <div className="flex-1">
                <h3>{getTestDisplayLabel(currentTest.name)}</h3>
                <p className="text-gray-600 mt-1">
                  Select workers qualified for this test type
                </p>
                {isStageFullyCompleted && (
                  <div className="mt-3 p-3 bg-amber-100 border border-amber-300 text-amber-900 rounded-md text-xs font-semibold">
                    This testing stage is completed for this order. Tester assignments are locked.
                  </div>
                )}
                {!isStageFullyCompleted && orderData?.assignments?.some((a: any) => a.stage === targetStage) && (
                  <div className="mt-3 p-3 bg-blue-50 border border-blue-200 text-blue-800 rounded-md text-xs">
                    Reassigning workers will only affect remaining transformers that have not completed this stage.
                  </div>
                )}
              </div>
            </div>
          </Card>

          {/* Worker Selection */}
          <Card className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h3>Available Workers ({availableWorkers.length})</h3>
              <Button
                variant="outline"
                size="sm"
                onClick={handleAutoDistribute}
                disabled={selectedWorkers.length === 0 || isStageFullyCompleted}
                className="gap-2"
              >
                <Sparkles className="w-4 h-4" />
                Auto Distribute
              </Button>
            </div>

            <div className="space-y-3">
              {availableWorkers.map((worker) => {
                const isSelected = selectedWorkers.find(w => w.id === worker.id);

                return (
                  <Card
                    key={worker.id}
                    className={`p-4 transition-all ${isSelected
                      ? 'border-2 border-blue-500 bg-blue-50'
                      : 'hover:shadow-md'
                      } ${isStageFullyCompleted ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'}`}
                    onClick={() => !isStageFullyCompleted && toggleWorkerSelection(worker)}
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 bg-gradient-to-br from-blue-500 to-purple-600 rounded-full flex items-center justify-center text-white font-medium">
                        {worker.name.split(' ').map(n => n[0]).join('')}
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <h4 className="text-base">{worker.name}</h4>
                          {isSelected && <CheckCircle2 className="w-5 h-5 text-blue-600" />}
                        </div>
                        <p className="text-sm text-gray-500">{worker.workerId}</p>
                      </div>
                      <div className="flex flex-col gap-2">
                        <Badge className={getStatusColor(worker.status)}>
                          {worker.status}
                        </Badge>
                        <Badge className={getExperienceColor(worker.experienceLevel)}>
                          <Award className="w-3 h-3 mr-1" />
                          {worker.experienceLevel}
                        </Badge>
                      </div>
                    </div>
                    <div className="mt-3 text-sm text-gray-600">
                      Current workload: {worker.currentWorkload} tests
                    </div>
                  </Card>
                );
              })}

              {availableWorkers.length === 0 && (
                <div className="text-center py-12 text-gray-500">
                  <User className="w-12 h-12 mx-auto mb-2 text-gray-400" />
                  <p>No workers available for this test type</p>
                </div>
              )}
            </div>
          </Card>

          {/* Distribution Section */}
          {selectedWorkers.length > 0 && (
            <Card className="p-6">
              <h3 className="mb-4">Transformer Distribution</h3>
              <div className="space-y-3">
                {selectedWorkers.map((worker) => (
                  <div key={worker.id} className="flex items-center gap-4">
                    <div className="flex-1">
                      <p className="font-medium">{worker.name}</p>
                      <p className="text-sm text-gray-500">{worker.workerId}</p>
                    </div>
                    <div className="flex items-end gap-2 w-60">
                      <div className="flex-1">
                        <Label className="text-xs">Number of Transformers</Label>
                        <Input
                          type="number"
                          min="0"
                          max={quantity}
                          value={workerCounts[worker.id] || ''}
                          disabled={isStageFullyCompleted}
                          onChange={(e) => {
                            setWorkerCounts({
                              ...workerCounts,
                              [worker.id]: e.target.value,
                            });
                            setDistributionMode('manual');
                          }}
                          className="mt-1"
                          placeholder="0"
                        />
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        type="button"
                        className="text-red-500 hover:text-red-700 hover:bg-red-50 mb-0.5"
                        disabled={isStageFullyCompleted}
                        onClick={() => {
                          setSelectedWorkers(selectedWorkers.filter(w => w.id !== worker.id));
                          const newCounts = { ...workerCounts };
                          delete newCounts[worker.id];
                          setWorkerCounts(newCounts);
                        }}
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                ))}

                {/* Total Summary */}
                <div className="pt-3 border-t-2 border-gray-200">
                  <div className="flex justify-between items-center">
                    <span className="font-medium">Total Assigned:</span>
                    <span className={`text-lg font-medium ${getTotalAssigned() === quantity ? 'text-green-600' : 'text-red-600'
                      }`}>
                      {getTotalAssigned()} / {quantity}
                    </span>
                  </div>
                  {getTotalAssigned() !== quantity && (
                    <p className="text-sm text-red-600 mt-2">
                      Please assign all {quantity} transformers before continuing
                    </p>
                  )}
                </div>
              </div>
            </Card>
          )}
        </div>

        {/* Right Column - Summary */}
        <div className="lg:col-span-1">
          <Card className="p-6 sticky top-6">
            <h3 className="mb-4">Order Summary</h3>
            <div className="space-y-4">
              <div>
                <p className="text-sm text-gray-500">Client Name</p>
                <p className="font-medium">{orderData.clientName}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Transformer</p>
                <p className="font-medium">{orderData.transformerName || orderData.transformer?.name || 'N/A'}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Total Quantity</p>
                <p className="font-medium">{quantity} units</p>
              </div>

              <div className="pt-4 border-t">
                <p className="text-sm text-gray-500 mb-3">Tests Completed</p>
                <div className="space-y-2">
                  {testAssignments.map((assignment, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-green-600" />
                      <span className="text-sm">{assignment.testType}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t">
                <p className="text-sm text-gray-500 mb-2">Current Test</p>
                <Badge className="bg-blue-100 text-blue-700 border-blue-300">
                  {currentTest.name}
                </Badge>
              </div>

              <div className="pt-4 border-t">
                <p className="text-sm text-gray-500 mb-2">Selected Workers</p>
                {selectedWorkers.length > 0 ? (
                  <div className="space-y-2">
                    {selectedWorkers.map(worker => (
                      <div key={worker.id} className="text-sm">
                        <p className="font-medium">{worker.name}</p>
                        <p className="text-gray-500">
                          {workerCounts[worker.id] || 0} transformers
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-gray-400 italic">No workers selected</p>
                )}
              </div>

              <Button
                className="w-full bg-blue-600 hover:bg-blue-700 mt-4"
                disabled={!isAssignmentValid()}
                onClick={handleNextTest}
              >
                {currentTestIndex < testTypes.length - 1 ? (
                  <>
                    Next Test
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </>
                ) : (
                  'Complete Assignment'
                )}
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
