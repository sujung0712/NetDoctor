import type {
  CauseCandidate,
  DiagnosticAnswer,
  FaultType,
  Severity,
} from './diagnosis';
import type { IncidentStatus } from './incident';

export interface AnswerComparisonRow {
  questionId: string;
  questionPrompt: string;
  leftAnswer: string | null;
  rightAnswer: string | null;
  differs: boolean;
}

export interface ComparisonRecordView {
  incidentId: string;
  title: string;
  faultType: FaultType;
  occurredAt: string;
  severity: Severity;
  status: IncidentStatus;
  resolutionMinutes?: number;
  isConclusive: boolean;
  conclusivenessNotice: string;
  userSymptomSummary: string;
  inputSummary: DiagnosticAnswer[];
  candidates: CauseCandidate[];
  evidence: string[];
  additionalChecksNeeded: string[];
  isSample?: boolean;
}

export interface SetDiffResult {
  common: string[];
  leftOnly: string[];
  rightOnly: string[];
}

export interface DiagnosisComparisonResult {
  left: ComparisonRecordView;
  right: ComparisonRecordView;
  sameFaultType: boolean;
  comparisonScopeNotice: string;
  scoreComparisonNotice: string;
  severityDiffers: boolean;
  statusDiffers: boolean;
  resolutionTimeDiffers: boolean;
  conclusivenessDiffers: boolean;
  answerRows: AnswerComparisonRow[];
  causesDiff: SetDiffResult;
  evidenceDiff: SetDiffResult;
  additionalChecksDiff: SetDiffResult;
  commonalities: string[];
  differences: string[];
}

export type ComparisonValidationErrorCode =
  | 'INSUFFICIENT_RECORDS'
  | 'MISSING_SELECTION'
  | 'DUPLICATE_SELECTION'
  | 'MISSING_DIAGNOSIS_DATA';

export interface ComparisonValidationResult {
  valid: boolean;
  errorCode?: ComparisonValidationErrorCode;
  message?: string;
}
