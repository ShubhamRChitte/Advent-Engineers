import { SecondaryPSReport } from './SecondaryPSReport';
import { Transformer } from './AfterPrimaryTransformersList';

interface CoreConfig {
  coreNumber: number;
  coreType: 'metering' | 'ps' | 'protection';
  coreId: string;
  accuracyClass?: string | undefined;
}

interface AfterPrimaryPSReportProps {
  transformer: Transformer;
  core: { coreNumber: number; coreId: string; accuracyClass?: string; };
  testerName: string;
  onBack: () => void;
  onFail?: () => void;
  primaryCurrent?: string;
  secondaryCurrent?: string;
  order?: any;
  onCompleteTimer?: () => Promise<void>;
  onNext?: () => void;
  onPrev?: () => void;
}

export function AfterPrimaryPSReport({
  transformer,
  core,
  testerName,
  onBack,
  onFail,
  primaryCurrent,
  secondaryCurrent,
  order,
  onCompleteTimer,
  onNext,
  onPrev,
}: AfterPrimaryPSReportProps) {

  return (
    <SecondaryPSReport
      transformer={transformer}
      coreId={core.coreId}
      coreNumber={core.coreNumber}
      testerName={testerName}
      onBack={onBack}
      onFail={onFail}
      stage="primary"
      readOnly={transformer.currentStage !== 'primary'}
      accuracyClass={core.accuracyClass}
      primaryCurrent={primaryCurrent || ''}
      secondaryCurrent={secondaryCurrent || ''}
      order={order}
      onCompleteTimer={onCompleteTimer || (async () => {})}
      onNext={onNext}
      onPrev={onPrev}
    />
  );
}
