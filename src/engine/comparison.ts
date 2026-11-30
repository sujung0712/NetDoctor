import {
  ANSWER_VALUE_LABELS,
  FAULT_TYPES,
  FAULT_TYPE_LABELS,
  INCIDENT_STATUS_LABELS,
  SEVERITY_LABELS,
  type AnswerComparisonRow,
  type CauseCandidate,
  type ComparisonRecordView,
  type ComparisonValidationResult,
  type DiagnosisComparisonResult,
  type DiagnosisResult,
  type DiagnosticAnswer,
  type IncidentRecord,
  type SetDiffResult,
} from '../types';
import { getQuestionsForFaultType } from './questions';

const VALID_FAULT_TYPES = new Set<string>(FAULT_TYPES);

const SAME_TYPE_SCORE_NOTICE =
  '동일 장애 유형의 규칙 체계를 기준으로 두 기록의 점검 응답, 원인 후보 및 판단 근거를 대조합니다. 규칙 적합도 점수는 실제 측정 확률이 아닌 사용자 응답 기반 규칙 일치 지표입니다.';

const CROSS_TYPE_SCORE_NOTICE =
  '서로 다른 장애 유형의 규칙 적합도 점수는 서로 다른 규칙 체계를 기준으로 계산되므로 직접 우열이나 확률을 비교하지 않습니다. 각 기록의 원인 후보와 점검 신호를 독립적으로 대조해 주세요.';

function parseTimestampMs(iso: string | undefined): number {
  if (!iso || typeof iso !== 'string') {
    return Number.NEGATIVE_INFINITY;
  }
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

function deduplicateNonEmpty(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function formatAnswerDisplay(answer: DiagnosticAnswer): string {
  const base =
    typeof answer.valueLabel === 'string' && answer.valueLabel.trim().length > 0
      ? answer.valueLabel.trim()
      : ANSWER_VALUE_LABELS[answer.value] ?? String(answer.value);
  const note = typeof answer.note === 'string' ? answer.note.trim() : '';
  return note ? `${base} (${note})` : base;
}

function computeStringSetDiff(leftItems: string[], rightItems: string[]): SetDiffResult {
  const leftClean = deduplicateNonEmpty(leftItems);
  const rightClean = deduplicateNonEmpty(rightItems);

  const leftSet = new Set(leftClean);
  const rightSet = new Set(rightClean);

  const common: string[] = [];
  const leftOnly: string[] = [];
  const rightOnly: string[] = [];

  for (const item of leftClean) {
    if (rightSet.has(item)) {
      common.push(item);
    } else {
      leftOnly.push(item);
    }
  }

  for (const item of rightClean) {
    if (!leftSet.has(item)) {
      rightOnly.push(item);
    }
  }

  return { common, leftOnly, rightOnly };
}

function computeCausesDiff(
  leftCandidates: CauseCandidate[],
  rightCandidates: CauseCandidate[]
): SetDiffResult {
  const normalize = (value: string | undefined): string =>
    typeof value === 'string' ? value.trim() : '';

  const leftClean = leftCandidates
    .map((candidate) => ({
      ruleId: normalize(candidate.ruleId),
      title: normalize(candidate.title) || normalize(candidate.ruleId),
    }))
    .filter((candidate) => candidate.title.length > 0);

  const rightClean = rightCandidates
    .map((candidate) => ({
      ruleId: normalize(candidate.ruleId),
      title: normalize(candidate.title) || normalize(candidate.ruleId),
    }))
    .filter((candidate) => candidate.title.length > 0);

  const rightRuleIds = new Set(
    rightClean.map((candidate) => candidate.ruleId).filter((id) => id.length > 0)
  );
  const rightTitles = new Set(rightClean.map((candidate) => candidate.title));

  const leftRuleIds = new Set(
    leftClean.map((candidate) => candidate.ruleId).filter((id) => id.length > 0)
  );
  const leftTitles = new Set(leftClean.map((candidate) => candidate.title));

  const common: string[] = [];
  const leftOnly: string[] = [];
  const rightOnly: string[] = [];

  const seenCommon = new Set<string>();
  const seenLeftOnly = new Set<string>();
  const seenRightOnly = new Set<string>();

  for (const item of leftClean) {
    const matched =
      (item.ruleId.length > 0 && rightRuleIds.has(item.ruleId)) ||
      rightTitles.has(item.title);
    if (matched) {
      if (!seenCommon.has(item.title)) {
        seenCommon.add(item.title);
        common.push(item.title);
      }
    } else if (!seenLeftOnly.has(item.title)) {
      seenLeftOnly.add(item.title);
      leftOnly.push(item.title);
    }
  }

  for (const item of rightClean) {
    const matched =
      (item.ruleId.length > 0 && leftRuleIds.has(item.ruleId)) ||
      leftTitles.has(item.title);
    if (!matched && !seenRightOnly.has(item.title)) {
      seenRightOnly.add(item.title);
      rightOnly.push(item.title);
    }
  }

  return { common, leftOnly, rightOnly };
}

function buildRecordView(
  incident: IncidentRecord & { diagnosisResult: DiagnosisResult }
): ComparisonRecordView {
  const dr = incident.diagnosisResult;
  const resolutionMinutes =
    incident.status === 'resolved' &&
    typeof incident.resolutionMinutes === 'number' &&
    Number.isFinite(incident.resolutionMinutes) &&
    incident.resolutionMinutes >= 0
      ? incident.resolutionMinutes
      : undefined;

  return {
    incidentId: incident.id,
    title: incident.title,
    faultType: dr.faultType,
    occurredAt: incident.occurredAt,
    severity: incident.severity,
    status: incident.status,
    resolutionMinutes,
    isConclusive: Boolean(dr.isConclusive),
    conclusivenessNotice:
      typeof dr.conclusivenessNotice === 'string' ? dr.conclusivenessNotice : '',
    userSymptomSummary:
      (typeof dr.userSymptomSummary === 'string' && dr.userSymptomSummary.trim().length > 0
        ? dr.userSymptomSummary
        : incident.symptomSummary) || '',
    inputSummary: dr.inputSummary,
    candidates: dr.candidates,
    evidence: dr.evidence,
    additionalChecksNeeded: dr.additionalChecksNeeded,
    isSample: incident.isSample,
  };
}

function buildAnswerComparisonRows(
  left: ComparisonRecordView,
  right: ComparisonRecordView,
  sameFaultType: boolean
): AnswerComparisonRow[] {
  if (!sameFaultType) {
    const rows: AnswerComparisonRow[] = [];
    for (const answer of left.inputSummary) {
      rows.push({
        questionId: answer.questionId,
        questionPrompt: answer.questionPrompt,
        leftAnswer: formatAnswerDisplay(answer),
        rightAnswer: null,
        differs: true,
      });
    }
    for (const answer of right.inputSummary) {
      rows.push({
        questionId: answer.questionId,
        questionPrompt: answer.questionPrompt,
        leftAnswer: null,
        rightAnswer: formatAnswerDisplay(answer),
        differs: true,
      });
    }
    return rows;
  }

  const leftById = new Map<string, DiagnosticAnswer>();
  for (const answer of left.inputSummary) {
    leftById.set(answer.questionId, answer);
  }

  const rightById = new Map<string, DiagnosticAnswer>();
  for (const answer of right.inputSummary) {
    rightById.set(answer.questionId, answer);
  }

  const orderedQuestionIds: string[] = [];
  const seenIds = new Set<string>();

  const canonicalQuestions = getQuestionsForFaultType(left.faultType);
  const canonicalPromptById = new Map<string, string>();
  for (const question of canonicalQuestions) {
    canonicalPromptById.set(question.id, question.prompt);
    if (leftById.has(question.id) || rightById.has(question.id)) {
      orderedQuestionIds.push(question.id);
      seenIds.add(question.id);
    }
  }

  for (const answer of left.inputSummary) {
    if (!seenIds.has(answer.questionId)) {
      orderedQuestionIds.push(answer.questionId);
      seenIds.add(answer.questionId);
    }
  }

  for (const answer of right.inputSummary) {
    if (!seenIds.has(answer.questionId)) {
      orderedQuestionIds.push(answer.questionId);
      seenIds.add(answer.questionId);
    }
  }

  return orderedQuestionIds.map((questionId) => {
    const leftEntry = leftById.get(questionId);
    const rightEntry = rightById.get(questionId);
    const leftAnswer = leftEntry ? formatAnswerDisplay(leftEntry) : null;
    const rightAnswer = rightEntry ? formatAnswerDisplay(rightEntry) : null;
    const questionPrompt =
      leftEntry?.questionPrompt ||
      rightEntry?.questionPrompt ||
      canonicalPromptById.get(questionId) ||
      questionId;

    return {
      questionId,
      questionPrompt,
      leftAnswer,
      rightAnswer,
      differs: leftAnswer !== rightAnswer,
    };
  });
}

/**
 * Checks whether an IncidentRecord contains a valid, usable DiagnosisResult
 * suitable for structured diagnosis comparison.
 */
export function hasUsableDiagnosisResult(
  record: IncidentRecord
): record is IncidentRecord & { diagnosisResult: DiagnosisResult } {
  if (!record || typeof record !== 'object') {
    return false;
  }
  const dr = record.diagnosisResult;
  if (!dr || typeof dr !== 'object') {
    return false;
  }
  return (
    typeof dr.faultType === 'string' &&
    VALID_FAULT_TYPES.has(dr.faultType) &&
    Array.isArray(dr.inputSummary) &&
    Array.isArray(dr.candidates) &&
    Array.isArray(dr.evidence) &&
    Array.isArray(dr.additionalChecksNeeded)
  );
}

/**
 * Filters incident records to those with usable diagnosis results,
 * sorted newest-first by occurredAt.
 */
export function getComparableIncidents(incidents: IncidentRecord[]): IncidentRecord[] {
  if (!Array.isArray(incidents)) {
    return [];
  }
  return incidents.filter(hasUsableDiagnosisResult).sort((a, b) => {
    const timeDiff = parseTimestampMs(b.occurredAt) - parseTimestampMs(a.occurredAt);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return b.occurredAt.localeCompare(a.occurredAt);
  });
}

/**
 * Validates that two selected incident IDs can be legitimately compared.
 */
export function validateComparisonSelection(
  incidents: IncidentRecord[],
  leftId: string,
  rightId: string
): ComparisonValidationResult {
  const comparable = getComparableIncidents(incidents);
  if (comparable.length < 2) {
    return {
      valid: false,
      errorCode: 'INSUFFICIENT_RECORDS',
      message:
        '진단 결과가 저장된 장애 이력이 2건 이상 있어야 비교할 수 있습니다. 먼저 장애 진단을 2건 이상 완료하고 이력으로 저장해 주세요.',
    };
  }

  const normalizedLeftId = typeof leftId === 'string' ? leftId.trim() : '';
  const normalizedRightId = typeof rightId === 'string' ? rightId.trim() : '';

  if (!normalizedLeftId || !normalizedRightId) {
    return {
      valid: false,
      errorCode: 'MISSING_SELECTION',
      message: '비교할 기준 기록(A)과 대조 기록(B)을 모두 선택해 주세요.',
    };
  }

  if (normalizedLeftId === normalizedRightId) {
    return {
      valid: false,
      errorCode: 'DUPLICATE_SELECTION',
      message:
        '동일한 장애 이력을 중복 선택할 수 없습니다. 서로 다른 두 기록을 선택해 주세요.',
    };
  }

  const leftRecord = comparable.find((record) => record.id === normalizedLeftId);
  const rightRecord = comparable.find((record) => record.id === normalizedRightId);

  if (!leftRecord || !rightRecord) {
    return {
      valid: false,
      errorCode: 'MISSING_DIAGNOSIS_DATA',
      message: '선택한 기록 중 진단 결과가 없는 이력이 포함되어 있습니다.',
    };
  }

  return { valid: true };
}

/**
 * Compares two distinct incident records that each carry a usable DiagnosisResult.
 * Returns null if either record lacks usable diagnosis data or both refer to the same incident.
 */
export function compareDiagnoses(
  leftIncident: IncidentRecord,
  rightIncident: IncidentRecord
): DiagnosisComparisonResult | null {
  if (
    !hasUsableDiagnosisResult(leftIncident) ||
    !hasUsableDiagnosisResult(rightIncident) ||
    leftIncident.id === rightIncident.id
  ) {
    return null;
  }

  const left = buildRecordView(leftIncident);
  const right = buildRecordView(rightIncident);

  const sameFaultType = left.faultType === right.faultType;
  const severityDiffers = left.severity !== right.severity;
  const statusDiffers = left.status !== right.status;
  const resolutionTimeDiffers = left.resolutionMinutes !== right.resolutionMinutes;
  const conclusivenessDiffers = left.isConclusive !== right.isConclusive;

  const comparisonScopeNotice = sameFaultType
    ? `동일 장애 유형(${FAULT_TYPE_LABELS[left.faultType]}) 기록 간 비교입니다. 동일한 질문 체계의 점검 응답, 원인 후보, 판단 근거, 추가 점검 사항 및 처리 이력을 항목별로 대조합니다.`
    : `서로 다른 장애 유형(${FAULT_TYPE_LABELS[left.faultType]} vs ${FAULT_TYPE_LABELS[right.faultType]}) 기록 간 비교입니다. 질문과 규칙 체계가 다르므로 점검 응답을 유형별로 분리 표시하며, 심각도·해결 여부·처리 시간과 판단 근거를 중심으로 대조합니다.`;

  const scoreComparisonNotice = sameFaultType
    ? SAME_TYPE_SCORE_NOTICE
    : CROSS_TYPE_SCORE_NOTICE;

  const answerRows = buildAnswerComparisonRows(left, right, sameFaultType);
  const causesDiff = computeCausesDiff(left.candidates, right.candidates);
  const evidenceDiff = computeStringSetDiff(left.evidence, right.evidence);
  const additionalChecksDiff = computeStringSetDiff(
    left.additionalChecksNeeded,
    right.additionalChecksNeeded
  );

  const commonalities: string[] = [];
  const differences: string[] = [];

  // 1. Fault type
  if (sameFaultType) {
    commonalities.push(
      `두 기록 모두 '${FAULT_TYPE_LABELS[left.faultType]}' 장애 유형으로 진단되었습니다.`
    );
  } else {
    differences.push(
      `장애 유형이 다릅니다: 기록 A는 '${FAULT_TYPE_LABELS[left.faultType]}', 기록 B는 '${FAULT_TYPE_LABELS[right.faultType]}'입니다.`
    );
  }

  // 2. Severity
  if (!severityDiffers) {
    commonalities.push(`심각도가 '${SEVERITY_LABELS[left.severity]}'으로 동일합니다.`);
  } else {
    differences.push(
      `심각도가 다릅니다: 기록 A는 '${SEVERITY_LABELS[left.severity]}', 기록 B는 '${SEVERITY_LABELS[right.severity]}'입니다.`
    );
  }

  // 3. Resolution status
  if (!statusDiffers) {
    commonalities.push(
      `해결 상태가 '${INCIDENT_STATUS_LABELS[left.status]}'으로 동일합니다.`
    );
  } else {
    differences.push(
      `해결 상태가 다릅니다: 기록 A는 '${INCIDENT_STATUS_LABELS[left.status]}', 기록 B는 '${INCIDENT_STATUS_LABELS[right.status]}'입니다.`
    );
  }

  // 4. Actual measured resolution time (never fabricated)
  if (left.resolutionMinutes !== undefined && right.resolutionMinutes !== undefined) {
    if (!resolutionTimeDiffers) {
      commonalities.push(
        `실제 처리 시간이 ${left.resolutionMinutes}분으로 동일합니다.`
      );
    } else {
      const minuteDiff = Math.abs(left.resolutionMinutes - right.resolutionMinutes);
      differences.push(
        `실제 처리 시간에 차이가 있습니다: 기록 A는 ${left.resolutionMinutes}분, 기록 B는 ${right.resolutionMinutes}분(차이 ${minuteDiff}분)입니다.`
      );
    }
  } else if (
    left.resolutionMinutes !== undefined ||
    right.resolutionMinutes !== undefined
  ) {
    const leftDuration =
      left.resolutionMinutes !== undefined ? `${left.resolutionMinutes}분` : '미측정';
    const rightDuration =
      right.resolutionMinutes !== undefined ? `${right.resolutionMinutes}분` : '미측정';
    differences.push(
      `실제 처리 시간 기록 여부가 다릅니다: 기록 A(${leftDuration}) vs 기록 B(${rightDuration}).`
    );
  }

  // 5. Conclusiveness
  if (!conclusivenessDiffers) {
    const label = left.isConclusive ? '확정적 단서 확보' : '추가 확인 필요(보류)';
    commonalities.push(`두 기록 모두 진단 판정 상태가 '${label}'로 동일합니다.`);
  } else {
    const leftLabel = left.isConclusive ? '확정적 단서 확보' : '추가 확인 필요(보류)';
    const rightLabel = right.isConclusive ? '확정적 단서 확보' : '추가 확인 필요(보류)';
    differences.push(
      `진단 판정 상태가 다릅니다: 기록 A는 '${leftLabel}', 기록 B는 '${rightLabel}'입니다.`
    );
  }

  // 6. User check responses
  if (sameFaultType) {
    const matchedAnswers = answerRows.filter((row) => !row.differs).length;
    const differedAnswers = answerRows.length - matchedAnswers;
    if (matchedAnswers > 0) {
      commonalities.push(
        `동일 장애 유형 점검 질문 중 ${matchedAnswers}개 항목의 응답이 일치합니다.`
      );
    }
    if (differedAnswers > 0) {
      differences.push(
        `점검 응답 ${answerRows.length}개 항목 중 ${differedAnswers}개 항목에서 응답 또는 분기 경로가 다릅니다.`
      );
    }
  } else {
    differences.push(
      `장애 유형이 달라 서로 다른 점검 질문 세트(기록 A ${left.inputSummary.length}문항, 기록 B ${right.inputSummary.length}문항)가 수행되었습니다.`
    );
  }

  // 7. Cause candidates diff
  if (causesDiff.common.length > 0) {
    commonalities.push(
      `공통 원인 후보 ${causesDiff.common.length}건이 도출되었습니다: ${causesDiff.common.join(', ')}.`
    );
  }
  if (causesDiff.leftOnly.length > 0 || causesDiff.rightOnly.length > 0) {
    differences.push(
      `서로 고유한 원인 후보가 도출되었습니다(기록 A 전용 ${causesDiff.leftOnly.length}건, 기록 B 전용 ${causesDiff.rightOnly.length}건).`
    );
  }

  // 8. Evidence diff
  if (evidenceDiff.common.length > 0) {
    commonalities.push(`공통 판단 근거 ${evidenceDiff.common.length}건이 확인되었습니다.`);
  }
  if (evidenceDiff.leftOnly.length > 0 || evidenceDiff.rightOnly.length > 0) {
    differences.push(
      `판단 근거에 차이가 있습니다(기록 A 전용 ${evidenceDiff.leftOnly.length}건, 기록 B 전용 ${evidenceDiff.rightOnly.length}건).`
    );
  }

  // 9. Additional checks needed diff
  if (additionalChecksDiff.common.length > 0) {
    commonalities.push(
      `공통 추가 점검 사항 ${additionalChecksDiff.common.length}건이 남아 있습니다.`
    );
  }
  if (additionalChecksDiff.leftOnly.length > 0 || additionalChecksDiff.rightOnly.length > 0) {
    differences.push(
      `추가 점검 사항에 차이가 있습니다(기록 A 전용 ${additionalChecksDiff.leftOnly.length}건, 기록 B 전용 ${additionalChecksDiff.rightOnly.length}건).`
    );
  }

  return {
    left,
    right,
    sameFaultType,
    comparisonScopeNotice,
    scoreComparisonNotice,
    severityDiffers,
    statusDiffers,
    resolutionTimeDiffers,
    conclusivenessDiffers,
    answerRows,
    causesDiff,
    evidenceDiff,
    additionalChecksDiff,
    commonalities,
    differences,
  };
}
