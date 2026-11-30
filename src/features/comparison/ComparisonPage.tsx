import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  GitCompareArrows,
  History,
  ListChecks,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Stethoscope,
} from 'lucide-react';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  getSeverityTone,
  getStatusTone,
} from '../../components';
import {
  compareDiagnoses,
  getComparableIncidents,
  validateComparisonSelection,
} from '../../engine';
import { formatReportTimestamp } from '../../storage';
import {
  FAULT_TYPE_LABELS,
  INCIDENT_STATUS_LABELS,
  SEVERITY_LABELS,
  type CauseCandidate,
  type ComparisonPageProps,
  type ComparisonRecordView,
  type ComponentTone,
  type SetDiffResult,
} from '../../types';

type SelectionState =
  | { mode: 'auto' }
  | { mode: 'cleared' }
  | { mode: 'custom'; leftId: string; rightId: string };

const LIKELIHOOD_LABELS: Record<CauseCandidate['likelihood'], string> = {
  high: '가능성 높음',
  medium: '가능성 보통',
  low: '가능성 낮음',
};

const LIKELIHOOD_TONES: Record<CauseCandidate['likelihood'], ComponentTone> = {
  high: 'cyan',
  medium: 'warning',
  low: 'neutral',
};

function formatResolutionMinutes(minutes?: number): string {
  if (typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 0) {
    return `${minutes}분`;
  }
  return '미해결 / 미기록';
}

function buildNormalizedSet(items: string[]): Set<string> {
  return new Set(items.map((item) => item.trim()));
}

function isInDiffSet(set: Set<string>, value: string): boolean {
  return set.has(value) || set.has(value.trim());
}

interface DiffSummaryBadgesProps {
  diff: SetDiffResult;
  unitLabel?: string;
}

function DiffSummaryBadges({ diff, unitLabel = '건' }: DiffSummaryBadgesProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone="success">
        공통 {diff.common.length}
        {unitLabel}
      </Badge>
      <Badge tone="cyan">
        A 단독 {diff.leftOnly.length}
        {unitLabel}
      </Badge>
      <Badge tone="warning">
        B 단독 {diff.rightOnly.length}
        {unitLabel}
      </Badge>
    </div>
  );
}

interface RecordSideHeaderProps {
  slotLabel: string;
  slotTone: ComponentTone;
  record: ComparisonRecordView;
}

function RecordSideHeader({ slotLabel, slotTone, record }: RecordSideHeaderProps) {
  return (
    <div className="rounded-xl border border-slate-800 bg-[#0b1220] p-4 min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={slotTone}>{slotLabel}</Badge>
        {record.isSample && <Badge tone="neutral">시연용 샘플</Badge>}
        <Badge tone={record.isConclusive ? 'success' : 'warning'}>
          {record.isConclusive ? '확정 판정' : '판정 보류'}
        </Badge>
      </div>
      <h3 className="mt-2.5 text-sm sm:text-base font-semibold text-slate-100 break-words leading-snug">
        {record.title}
      </h3>
      <p className="mt-1.5 text-xs text-slate-400 break-words leading-relaxed">
        {record.userSymptomSummary || '입력된 증상 요약이 없습니다.'}
      </p>
    </div>
  );
}

interface DiffStringListPanelProps {
  slotLabel: string;
  slotTone: ComponentTone;
  side: 'left' | 'right';
  items: string[];
  commonSet: Set<string>;
  emptyText: string;
}

function DiffStringListPanel({
  slotLabel,
  slotTone,
  side,
  items,
  commonSet,
  emptyText,
}: DiffStringListPanelProps) {
  const uniqueLabel = side === 'left' ? 'A 단독' : 'B 단독';
  const uniqueTone: ComponentTone = side === 'left' ? 'cyan' : 'warning';

  return (
    <div className="rounded-xl border border-slate-800 bg-[#0b1220] p-4 min-w-0">
      <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-800/80">
        <Badge tone={slotTone}>{slotLabel}</Badge>
        <span className="text-xs text-slate-400 font-mono">{items.length}건</span>
      </div>

      {items.length === 0 ? (
        <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">{emptyText}</p>
      ) : (
        <ul className="space-y-2.5">
          {items.map((item, idx) => {
            const isCommon = isInDiffSet(commonSet, item);
            return (
              <li
                key={`${side}-${idx}-${item}`}
                className={`rounded-lg border px-3 py-2.5 text-xs sm:text-sm leading-relaxed break-words ${
                  isCommon
                    ? 'border-emerald-500/30 bg-emerald-500/5 text-slate-200'
                    : 'border-slate-800 bg-[#111b2e]/80 text-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="min-w-0 flex-1">{item}</span>
                  <Badge tone={isCommon ? 'success' : uniqueTone} className="shrink-0">
                    {isCommon ? '공통' : uniqueLabel}
                  </Badge>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

interface CandidateListPanelProps {
  slotLabel: string;
  slotTone: ComponentTone;
  side: 'left' | 'right';
  record: ComparisonRecordView;
  sameFaultType: boolean;
  commonCauses: Set<string>;
}

function CandidateListPanel({
  slotLabel,
  slotTone,
  side,
  record,
  sameFaultType,
  commonCauses,
}: CandidateListPanelProps) {
  const uniqueLabel = side === 'left' ? 'A 단독' : 'B 단독';
  const uniqueTone: ComponentTone = side === 'left' ? 'cyan' : 'warning';

  return (
    <div className="rounded-xl border border-slate-800 bg-[#0b1220] p-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-800/80">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Badge tone={slotTone}>{slotLabel}</Badge>
          <span className="text-xs text-slate-300 font-medium truncate">
            {FAULT_TYPE_LABELS[record.faultType]}
          </span>
        </div>
        <span className="text-xs text-slate-400 font-mono">
          후보 {record.candidates.length}건
        </span>
      </div>

      {record.candidates.length === 0 ? (
        <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
          도출된 원인 후보가 없습니다.
        </p>
      ) : (
        <ul className="space-y-3">
          {record.candidates.map((candidate) => {
            const isCommon = isInDiffSet(commonCauses, candidate.title);
            return (
              <li
                key={`${side}-${candidate.id}`}
                className={`rounded-xl border p-3.5 min-w-0 ${
                  isCommon
                    ? 'border-emerald-500/35 bg-emerald-500/5'
                    : 'border-slate-800 bg-[#111b2e]/90'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-100 break-words min-w-0 flex-1">
                    {candidate.title}
                  </h4>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Badge tone={isCommon ? 'success' : uniqueTone}>
                      {isCommon ? '공통 후보' : uniqueLabel}
                    </Badge>
                    <Badge tone={LIKELIHOOD_TONES[candidate.likelihood]}>
                      {LIKELIHOOD_LABELS[candidate.likelihood]}
                    </Badge>
                  </div>
                </div>

                <p className="mt-2 text-xs text-slate-300 leading-relaxed break-words">
                  {candidate.explanation}
                </p>

                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                  <span className="inline-flex items-center rounded-md border border-slate-700/80 bg-[#0b1220] px-2 py-0.5 font-mono text-slate-300">
                    {sameFaultType
                      ? `규칙 점수 ${candidate.score}점`
                      : `개별 규칙 참고 점수 ${candidate.score}점 (유형 간 직접 비교 제외)`}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function ComparisonPage({
  incidents,
  onStartDiagnosis,
  onOpenHistory,
  onOpenReport,
}: ComparisonPageProps) {
  const comparable = useMemo(() => getComparableIncidents(incidents), [incidents]);
  const [selection, setSelection] = useState<SelectionState>({ mode: 'auto' });

  const { leftId, rightId } = useMemo(() => {
    if (comparable.length < 2) {
      return { leftId: '', rightId: '' };
    }
    if (selection.mode === 'auto') {
      return {
        leftId: comparable[0]?.id ?? '',
        rightId: comparable[1]?.id ?? '',
      };
    }
    if (selection.mode === 'cleared') {
      return { leftId: '', rightId: '' };
    }
    const hasLeft = comparable.some((item) => item.id === selection.leftId);
    const hasRight = comparable.some((item) => item.id === selection.rightId);
    return {
      leftId: hasLeft ? selection.leftId : '',
      rightId: hasRight ? selection.rightId : '',
    };
  }, [comparable, selection]);

  const validation = useMemo(
    () => validateComparisonSelection(incidents, leftId, rightId),
    [incidents, leftId, rightId]
  );

  const selectedLeftRecord = useMemo(
    () => comparable.find((item) => item.id === leftId) ?? null,
    [comparable, leftId]
  );

  const selectedRightRecord = useMemo(
    () => comparable.find((item) => item.id === rightId) ?? null,
    [comparable, rightId]
  );

  const comparison = useMemo(() => {
    if (!validation.valid || !selectedLeftRecord || !selectedRightRecord) {
      return null;
    }
    return compareDiagnoses(selectedLeftRecord, selectedRightRecord);
  }, [validation.valid, selectedLeftRecord, selectedRightRecord]);

  const commonCauses = useMemo(
    () => buildNormalizedSet(comparison?.causesDiff.common ?? []),
    [comparison]
  );
  const commonEvidence = useMemo(
    () => buildNormalizedSet(comparison?.evidenceDiff.common ?? []),
    [comparison]
  );
  const commonChecks = useMemo(
    () => buildNormalizedSet(comparison?.additionalChecksDiff.common ?? []),
    [comparison]
  );

  const handleLeftChange = (nextLeftId: string) => {
    setSelection({
      mode: 'custom',
      leftId: nextLeftId,
      rightId,
    });
  };

  const handleRightChange = (nextRightId: string) => {
    setSelection({
      mode: 'custom',
      leftId,
      rightId: nextRightId,
    });
  };

  const handleResetSelection = () => {
    setSelection({ mode: 'cleared' });
  };

  const handleAutoSelectLatest = () => {
    setSelection({ mode: 'auto' });
  };

  const handleSwapSelection = () => {
    if (!leftId || !rightId || leftId === rightId) {
      return;
    }
    setSelection({
      mode: 'custom',
      leftId: rightId,
      rightId: leftId,
    });
  };

  const manualOnlyCount = Math.max(0, incidents.length - comparable.length);
  const isDuplicateSelection =
    validation.errorCode === 'DUPLICATE_SELECTION' ||
    (leftId.length > 0 && leftId === rightId);
  const isMissingSelection =
    !isDuplicateSelection &&
    (validation.errorCode === 'MISSING_SELECTION' || !leftId || !rightId);

  const selectClass =
    'w-full min-w-0 max-w-full rounded-xl bg-[#0b1220] border border-slate-700/90 px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/25 transition-colors';

  return (
    <div className="space-y-6 min-w-0">
      {/* Page Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="cyan">진단 결과 대조</Badge>
            <span className="text-xs text-slate-400 font-mono">
              비교 가능 기록 {comparable.length}건
            </span>
          </div>
          <h1 className="mt-2 text-xl sm:text-2xl font-bold text-slate-100 tracking-tight">
            진단 기록 비교
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-400 leading-relaxed">
            진단 마법사로 저장된 두 장애 기록을 좌우로 대조하여 공통점, 차이점, 점검 응답, 원인
            후보와 판단 근거를 객관적으로 검토합니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<History className="w-4 h-4" />}
            onClick={onOpenHistory}
          >
            장애 이력
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Stethoscope className="w-4 h-4" />}
            onClick={onStartDiagnosis}
          >
            새 진단 시작
          </Button>
        </div>
      </header>

      {/* Data Insufficient State (< 2 comparable records) */}
      {comparable.length < 2 ? (
        <div className="space-y-4">
          <AlertBanner
            tone="warning"
            title={`비교 가능한 진단 기록이 부족합니다 (현재 ${comparable.length}건 / 최소 2건 필요)`}
            description={
              manualOnlyCount > 0
                ? `진단 마법사를 통해 저장된 기록이 2건 이상 있어야 비교할 수 있습니다. 수동 등록된 기록 ${manualOnlyCount}건은 진단 응답 데이터가 없어 비교 대상에서 제외됩니다.`
                : '진단 마법사를 통해 저장된 장애 진단 기록이 최소 2건 이상 필요합니다. 진단을 완료하고 이력에 저장한 뒤 다시 비교해 보세요.'
            }
          />

          <EmptyState
            icon={<GitCompareArrows className="w-6 h-6" />}
            title={
              comparable.length === 0
                ? '비교할 진단 기록이 아직 없습니다'
                : '비교 가능한 진단 기록이 1건뿐입니다'
            }
            description={
              comparable.length === 0
                ? '진단 마법사를 실행해 장애 원인을 분석하고 이력에 2건 이상 저장하거나, 대시보드에서 시연용 샘플 데이터를 불러와 비교 기능을 바로 확인해 보세요.'
                : '현재 저장된 진단 기록이 1건입니다. 진단 마법사로 1건 이상의 기록을 추가로 저장하면 두 진단 결과를 좌우로 대조할 수 있습니다.'
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <Button
                  variant="primary"
                  leftIcon={<Stethoscope className="w-4 h-4" />}
                  onClick={onStartDiagnosis}
                >
                  진단 마법사 시작
                </Button>
                <Button
                  variant="secondary"
                  leftIcon={<History className="w-4 h-4" />}
                  onClick={onOpenHistory}
                >
                  장애 이력 보기
                </Button>
              </div>
            }
          />
        </div>
      ) : (
        <>
          {/* Record Selection Bar */}
          <Card
            title="비교 대상 선택"
            subtitle="기준 기록 (A)와 대조 기록 (B)를 선택하면 10대 진단 항목을 좌우로 비교합니다."
            headerAction={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Sparkles className="w-3.5 h-3.5" />}
                  onClick={handleAutoSelectLatest}
                >
                  최근 2건 자동 선택
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                  onClick={handleResetSelection}
                >
                  비교 초기화
                </Button>
              </div>
            }
          >
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-4 items-end">
              <div className="min-w-0">
                <label
                  htmlFor="compare-left-select"
                  className="block text-xs font-semibold text-cyan-300 mb-1.5"
                >
                  기준 기록 (A)
                </label>
                <select
                  id="compare-left-select"
                  value={leftId}
                  onChange={(e) => handleLeftChange(e.target.value)}
                  className={selectClass}
                >
                  <option value="">-- 기준 기록 (A) 선택 --</option>
                  {comparable.map((record) => (
                    <option key={record.id} value={record.id}>
                      {record.title} · {FAULT_TYPE_LABELS[record.faultType]} (
                      {formatReportTimestamp(record.occurredAt)})
                      {record.isSample ? ' [샘플]' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-center lg:pb-0.5">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<ArrowLeftRight className="w-4 h-4" />}
                  onClick={handleSwapSelection}
                  disabled={!leftId || !rightId || leftId === rightId}
                  aria-label="기준 기록 (A)와 대조 기록 (B) 위치 바꾸기"
                >
                  좌우 전환
                </Button>
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="compare-right-select"
                  className="block text-xs font-semibold text-amber-300 mb-1.5"
                >
                  대조 기록 (B)
                </label>
                <select
                  id="compare-right-select"
                  value={rightId}
                  onChange={(e) => handleRightChange(e.target.value)}
                  className={selectClass}
                >
                  <option value="">-- 대조 기록 (B) 선택 --</option>
                  {comparable.map((record) => (
                    <option key={record.id} value={record.id}>
                      {record.title} · {FAULT_TYPE_LABELS[record.faultType]} (
                      {formatReportTimestamp(record.occurredAt)})
                      {record.isSample ? ' [샘플]' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {manualOnlyCount > 0 && (
              <p className="mt-3 text-xs text-slate-400">
                참고: 진단 마법사 결과가 없는 수동 등록 이력 {manualOnlyCount}건은 비교 목록에서
                자동 제외됩니다.
              </p>
            )}
          </Card>

          {/* Validation Guards */}
          {isDuplicateSelection && (
            <AlertBanner
              tone="warning"
              title="동일한 진단 기록은 중복 비교할 수 없습니다"
              description={
                validation.message ||
                '기준 기록 (A)와 대조 기록 (B)에 서로 다른 진단 기록을 선택해 주세요.'
              }
            />
          )}

          {isMissingSelection && (
            <EmptyState
              icon={<GitCompareArrows className="w-6 h-6" />}
              title="비교할 두 진단 기록을 선택해 주세요"
              description="상단 선택 영역에서 기준 기록 (A)와 대조 기록 (B)를 각각 고르면 공통점, 차이점 및 10대 상세 비교 표가 표시됩니다."
              action={
                <Button
                  variant="primary"
                  leftIcon={<Sparkles className="w-4 h-4" />}
                  onClick={handleAutoSelectLatest}
                >
                  최근 2건 자동 선택
                </Button>
              }
            />
          )}

          {!isDuplicateSelection &&
            !isMissingSelection &&
            validation.errorCode === 'MISSING_DIAGNOSIS_DATA' && (
              <AlertBanner
                tone="warning"
                title="비교할 진단 데이터가 불완전합니다"
                description={
                  validation.message ||
                  '선택한 기록 중 진단 마법사 결과 데이터가 누락된 항목이 있습니다.'
                }
              />
            )}

          {/* Full Comparison View */}
          {validation.valid && comparison && (
            <div className="space-y-6">
              {/* Prominent Score & Scope Comparison Notice */}
              <AlertBanner
                tone={comparison.sameFaultType ? 'cyan' : 'warning'}
                title={
                  comparison.sameFaultType
                    ? '동일 장애 유형 비교 안내'
                    : '서로 다른 장애 유형 비교 안내 — 점수 직접 우열·확률 비교 금지'
                }
                description={`${comparison.scoreComparisonNotice}${
                  comparison.comparisonScopeNotice &&
                  comparison.comparisonScopeNotice !== comparison.scoreComparisonNotice
                    ? ` ${comparison.comparisonScopeNotice}`
                    : ''
                }`}
              />

              {/* Commonalities & Differences Summary Cards */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Card
                  title="공통점 요약"
                  subtitle="두 진단 기록에서 일치하게 확인된 항목입니다."
                  headerAction={
                    <Badge tone="success">{comparison.commonalities.length}건</Badge>
                  }
                >
                  {comparison.commonalities.length === 0 ? (
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                      두 기록 간에 직접 일치하는 주요 공통점이 확인되지 않았습니다.
                    </p>
                  ) : (
                    <ul className="space-y-2.5">
                      {comparison.commonalities.map((item, idx) => (
                        <li
                          key={`commonality-${idx}-${item}`}
                          className="flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5 text-xs sm:text-sm text-slate-200 leading-relaxed"
                        >
                          <CheckCircle2
                            className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 break-words">{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                <Card
                  title="차이점 요약"
                  subtitle="두 진단 기록 사이에서 다르게 나타난 핵심 항목입니다."
                  headerAction={
                    <Badge tone="warning">{comparison.differences.length}건</Badge>
                  }
                >
                  {comparison.differences.length === 0 ? (
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                      두 기록 간에 두드러진 차이점이 감지되지 않았습니다.
                    </p>
                  ) : (
                    <ul className="space-y-2.5">
                      {comparison.differences.map((item, idx) => (
                        <li
                          key={`difference-${idx}-${item}`}
                          className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/5 px-3.5 py-2.5 text-xs sm:text-sm text-slate-200 leading-relaxed"
                        >
                          <AlertTriangle
                            className="w-4 h-4 text-amber-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 break-words">{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>

              {/* Items 1-5: Basic Metadata Side-by-Side Comparison */}
              <Card
                title="기본 장애 정보 좌우 비교 (항목 1~5)"
                subtitle="장애 유형, 발생 시각, 심각도, 해결 여부 및 실제 처리 시간을 나란히 대조합니다."
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">
                  <RecordSideHeader
                    slotLabel="기준 기록 (A)"
                    slotTone="cyan"
                    record={comparison.left}
                  />
                  <RecordSideHeader
                    slotLabel="대조 기록 (B)"
                    slotTone="warning"
                    record={comparison.right}
                  />
                </div>

                {/* Desktop column header */}
                <div className="hidden md:grid md:grid-cols-[190px_1fr_1fr] gap-3 px-4 py-2 text-xs font-semibold text-slate-400 border-b border-slate-800">
                  <span>비교 항목</span>
                  <span className="text-cyan-300">기준 기록 (A)</span>
                  <span className="text-amber-300">대조 기록 (B)</span>
                </div>

                <div className="divide-y divide-slate-800/80">
                  {/* 1. 장애 유형 */}
                  <div
                    className={`grid grid-cols-1 md:grid-cols-[190px_1fr_1fr] gap-2.5 md:gap-3 px-3 sm:px-4 py-3.5 ${
                      !comparison.sameFaultType ? 'bg-amber-500/5' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-300">1. 장애 유형</span>
                      <Badge tone={comparison.sameFaultType ? 'success' : 'warning'}>
                        {comparison.sameFaultType ? '동일' : '차이'}
                      </Badge>
                    </div>
                    <div className="min-w-0">
                      <span className="md:hidden block text-[11px] font-semibold text-cyan-300 mb-1">
                        기준 기록 (A)
                      </span>
                      <span className="text-sm font-medium text-slate-100 break-words">
                        {FAULT_TYPE_LABELS[comparison.left.faultType]}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="md:hidden block text-[11px] font-semibold text-amber-300 mb-1">
                        대조 기록 (B)
                      </span>
                      <span className="text-sm font-medium text-slate-100 break-words">
                        {FAULT_TYPE_LABELS[comparison.right.faultType]}
                      </span>
                    </div>
                  </div>

                  {/* 2. 장애 발생 시각 */}
                  <div className="grid grid-cols-1 md:grid-cols-[190px_1fr_1fr] gap-2.5 md:gap-3 px-3 sm:px-4 py-3.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-300">
                        2. 장애 발생 시각
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="md:hidden block text-[11px] font-semibold text-cyan-300 mb-1">
                        기준 기록 (A)
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-mono text-slate-200 break-all">
                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        {formatReportTimestamp(comparison.left.occurredAt)}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="md:hidden block text-[11px] font-semibold text-amber-300 mb-1">
                        대조 기록 (B)
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-mono text-slate-200 break-all">
                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        {formatReportTimestamp(comparison.right.occurredAt)}
                      </span>
                    </div>
                  </div>

                  {/* 3. 심각도 */}
                  <div
                    className={`grid grid-cols-1 md:grid-cols-[190px_1fr_1fr] gap-2.5 md:gap-3 px-3 sm:px-4 py-3.5 ${
                      comparison.severityDiffers ? 'bg-amber-500/5' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-300">3. 심각도</span>
                      <Badge tone={comparison.severityDiffers ? 'warning' : 'neutral'}>
                        {comparison.severityDiffers ? '차이' : '동일'}
                      </Badge>
                    </div>
                    <div className="min-w-0">
                      <span className="md:hidden block text-[11px] font-semibold text-cyan-300 mb-1">
                        기준 기록 (A)
                      </span>
                      <Badge tone={getSeverityTone(comparison.left.severity)}>
                        {SEVERITY_LABELS[comparison.left.severity]}
                      </Badge>
                    </div>
                    <div className="min-w-0">
                      <span className="md:hidden block text-[11px] font-semibold text-amber-300 mb-1">
                        대조 기록 (B)
                      </span>
                      <Badge tone={getSeverityTone(comparison.right.severity)}>
                        {SEVERITY_LABELS[comparison.right.severity]}
                      </Badge>
                    </div>
                  </div>

                  {/* 4. 해결 여부 */}
                  <div
                    className={`grid grid-cols-1 md:grid-cols-[190px_1fr_1fr] gap-2.5 md:gap-3 px-3 sm:px-4 py-3.5 ${
                      comparison.statusDiffers ? 'bg-amber-500/5' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-300">4. 해결 여부</span>
                      <Badge tone={comparison.statusDiffers ? 'warning' : 'neutral'}>
                        {comparison.statusDiffers ? '차이' : '동일'}
                      </Badge>
                    </div>
                    <div className="min-w-0">
                      <span className="md:hidden block text-[11px] font-semibold text-cyan-300 mb-1">
                        기준 기록 (A)
                      </span>
                      <Badge tone={getStatusTone(comparison.left.status)}>
                        {INCIDENT_STATUS_LABELS[comparison.left.status]}
                      </Badge>
                    </div>
                    <div className="min-w-0">
                      <span className="md:hidden block text-[11px] font-semibold text-amber-300 mb-1">
                        대조 기록 (B)
                      </span>
                      <Badge tone={getStatusTone(comparison.right.status)}>
                        {INCIDENT_STATUS_LABELS[comparison.right.status]}
                      </Badge>
                    </div>
                  </div>

                  {/* 5. 실제 처리 시간 */}
                  <div
                    className={`grid grid-cols-1 md:grid-cols-[190px_1fr_1fr] gap-2.5 md:gap-3 px-3 sm:px-4 py-3.5 ${
                      comparison.resolutionTimeDiffers ? 'bg-amber-500/5' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-300">
                        5. 실제 처리 시간
                      </span>
                      <Badge tone={comparison.resolutionTimeDiffers ? 'warning' : 'neutral'}>
                        {comparison.resolutionTimeDiffers ? '차이' : '동일'}
                      </Badge>
                    </div>
                    <div className="min-w-0">
                      <span className="md:hidden block text-[11px] font-semibold text-cyan-300 mb-1">
                        기준 기록 (A)
                      </span>
                      <span
                        className={`text-sm font-mono ${
                          typeof comparison.left.resolutionMinutes === 'number'
                            ? 'text-slate-100 font-semibold'
                            : 'text-slate-400'
                        }`}
                      >
                        {formatResolutionMinutes(comparison.left.resolutionMinutes)}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="md:hidden block text-[11px] font-semibold text-amber-300 mb-1">
                        대조 기록 (B)
                      </span>
                      <span
                        className={`text-sm font-mono ${
                          typeof comparison.right.resolutionMinutes === 'number'
                            ? 'text-slate-100 font-semibold'
                            : 'text-slate-400'
                        }`}
                      >
                        {formatResolutionMinutes(comparison.right.resolutionMinutes)}
                      </span>
                    </div>
                  </div>

                  {/* Supplementary: 판정 상태 */}
                  <div
                    className={`grid grid-cols-1 md:grid-cols-[190px_1fr_1fr] gap-2.5 md:gap-3 px-3 sm:px-4 py-3.5 ${
                      comparison.conclusivenessDiffers ? 'bg-amber-500/5' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-300">판정 확정 여부</span>
                      <Badge tone={comparison.conclusivenessDiffers ? 'warning' : 'neutral'}>
                        {comparison.conclusivenessDiffers ? '차이' : '동일'}
                      </Badge>
                    </div>
                    <div className="min-w-0 space-y-1">
                      <span className="md:hidden block text-[11px] font-semibold text-cyan-300">
                        기준 기록 (A)
                      </span>
                      <div className="flex items-center gap-1.5 text-xs text-slate-200">
                        {comparison.left.isConclusive ? (
                          <ShieldCheck
                            className="w-4 h-4 text-emerald-400 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <ShieldAlert
                            className="w-4 h-4 text-amber-400 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="break-words">{comparison.left.conclusivenessNotice}</span>
                      </div>
                    </div>
                    <div className="min-w-0 space-y-1">
                      <span className="md:hidden block text-[11px] font-semibold text-amber-300">
                        대조 기록 (B)
                      </span>
                      <div className="flex items-center gap-1.5 text-xs text-slate-200">
                        {comparison.right.isConclusive ? (
                          <ShieldCheck
                            className="w-4 h-4 text-emerald-400 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <ShieldAlert
                            className="w-4 h-4 text-amber-400 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="break-words">{comparison.right.conclusivenessNotice}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </Card>

              {/* Item 6: User Check Answers Table / Responsive Cards */}
              <Card
                title="사용자 점검 응답 대조 (항목 6)"
                subtitle="진단 마법사 질문별 응답을 비교하여 일치 여부와 분기 지점을 확인합니다."
                headerAction={
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="success">
                      일치 {comparison.answerRows.filter((row) => !row.differs).length}건
                    </Badge>
                    <Badge tone="warning">
                      차이 {comparison.answerRows.filter((row) => row.differs).length}건
                    </Badge>
                  </div>
                }
              >
                {comparison.answerRows.length === 0 ? (
                  <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                    저장된 사용자 점검 응답 데이터가 없습니다.
                  </p>
                ) : (
                  <>
                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-800">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[#0b1220] border-b border-slate-800 text-xs font-semibold text-slate-400">
                            <th scope="col" className="px-4 py-3 w-[42%]">
                              점검 질문
                            </th>
                            <th scope="col" className="px-4 py-3 w-[22%] text-cyan-300">
                              기준 기록 (A)
                            </th>
                            <th scope="col" className="px-4 py-3 w-[22%] text-amber-300">
                              대조 기록 (B)
                            </th>
                            <th scope="col" className="px-4 py-3 w-[14%] text-right">
                              대조 결과
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/80 text-sm">
                          {comparison.answerRows.map((row, idx) => (
                            <tr
                              key={`${row.questionId}-${idx}`}
                              className={row.differs ? 'bg-amber-500/5' : 'bg-transparent'}
                            >
                              <td className="px-4 py-3 text-slate-200 align-top break-words">
                                {row.questionPrompt}
                              </td>
                              <td className="px-4 py-3 align-top break-words">
                                {row.leftAnswer ? (
                                  <span className="text-slate-100 font-medium">
                                    {row.leftAnswer}
                                  </span>
                                ) : (
                                  <span className="text-xs text-slate-500 italic">
                                    미응답 / 해당 없음
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 align-top break-words">
                                {row.rightAnswer ? (
                                  <span className="text-slate-100 font-medium">
                                    {row.rightAnswer}
                                  </span>
                                ) : (
                                  <span className="text-xs text-slate-500 italic">
                                    미응답 / 해당 없음
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 align-top text-right">
                                <Badge tone={row.differs ? 'warning' : 'success'}>
                                  {row.differs ? '차이' : '일치'}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Stacked Cards (Zero horizontal overflow at 390px) */}
                    <div className="md:hidden space-y-3">
                      {comparison.answerRows.map((row, idx) => (
                        <div
                          key={`${row.questionId}-mobile-${idx}`}
                          className={`rounded-xl border p-3.5 space-y-2.5 ${
                            row.differs
                              ? 'border-amber-500/35 bg-amber-500/5'
                              : 'border-slate-800 bg-[#0b1220]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-200 leading-relaxed break-words min-w-0 flex-1">
                              {row.questionPrompt}
                            </p>
                            <Badge tone={row.differs ? 'warning' : 'success'} className="shrink-0">
                              {row.differs ? '차이' : '일치'}
                            </Badge>
                          </div>

                          <div className="grid grid-cols-1 gap-2">
                            <div className="rounded-lg border border-slate-800 bg-[#111b2e]/90 px-3 py-2">
                              <span className="block text-[11px] font-semibold text-cyan-300">
                                기준 기록 (A)
                              </span>
                              <span className="mt-0.5 block text-xs text-slate-100 break-words">
                                {row.leftAnswer ?? '미응답 / 해당 없음'}
                              </span>
                            </div>
                            <div className="rounded-lg border border-slate-800 bg-[#111b2e]/90 px-3 py-2">
                              <span className="block text-[11px] font-semibold text-amber-300">
                                대조 기록 (B)
                              </span>
                              <span className="mt-0.5 block text-xs text-slate-100 break-words">
                                {row.rightAnswer ?? '미응답 / 해당 없음'}
                              </span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </Card>

              {/* Item 7: Cause Candidates Side-by-Side Comparison */}
              <Card
                title="가능한 원인 후보 좌우 비교 (항목 7)"
                subtitle="각 기록에서 도출된 원인 후보를 공통·단독 여부와 함께 나란히 확인합니다."
                headerAction={<DiffSummaryBadges diff={comparison.causesDiff} />}
              >
                {!comparison.sameFaultType && (
                  <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100 leading-relaxed">
                    서로 다른 장애 유형({FAULT_TYPE_LABELS[comparison.left.faultType]} vs{' '}
                    {FAULT_TYPE_LABELS[comparison.right.faultType]})이므로 각 기록의 원인 후보를
                    독립적으로 표시합니다. A와 B 간 점수 우열이나 상대 확률은 비교하지 않습니다.
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <CandidateListPanel
                    slotLabel="기준 기록 (A)"
                    slotTone="cyan"
                    side="left"
                    record={comparison.left}
                    sameFaultType={comparison.sameFaultType}
                    commonCauses={commonCauses}
                  />
                  <CandidateListPanel
                    slotLabel="대조 기록 (B)"
                    slotTone="warning"
                    side="right"
                    record={comparison.right}
                    sameFaultType={comparison.sameFaultType}
                    commonCauses={commonCauses}
                  />
                </div>
              </Card>

              {/* Item 8: Evidence Side-by-Side Comparison */}
              <Card
                title="판단 근거 좌우 비교 (항목 8)"
                subtitle="진단 엔진이 원인 도출에 활용한 근거 항목의 공통·차이 분포입니다."
                headerAction={<DiffSummaryBadges diff={comparison.evidenceDiff} />}
              >
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <DiffStringListPanel
                    slotLabel="기준 기록 (A)"
                    slotTone="cyan"
                    side="left"
                    items={comparison.left.evidence}
                    commonSet={commonEvidence}
                    emptyText="기록된 판단 근거가 없습니다."
                  />
                  <DiffStringListPanel
                    slotLabel="대조 기록 (B)"
                    slotTone="warning"
                    side="right"
                    items={comparison.right.evidence}
                    commonSet={commonEvidence}
                    emptyText="기록된 판단 근거가 없습니다."
                  />
                </div>
              </Card>

              {/* Item 9: Additional Checks Needed Side-by-Side Comparison */}
              <Card
                title="추가 점검 사항 좌우 비교 (항목 9)"
                subtitle="미확인 응답이나 보류 요인으로 인해 추가로 권장된 점검 항목입니다."
                headerAction={<DiffSummaryBadges diff={comparison.additionalChecksDiff} />}
              >
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <DiffStringListPanel
                    slotLabel="기준 기록 (A)"
                    slotTone="cyan"
                    side="left"
                    items={comparison.left.additionalChecksNeeded}
                    commonSet={commonChecks}
                    emptyText="추가 점검 사항이 없습니다."
                  />
                  <DiffStringListPanel
                    slotLabel="대조 기록 (B)"
                    slotTone="warning"
                    side="right"
                    items={comparison.right.additionalChecksNeeded}
                    commonSet={commonChecks}
                    emptyText="추가 점검 사항이 없습니다."
                  />
                </div>
              </Card>

              {/* Item 10: Per-Record Report Action Footer */}
              <Card
                title="개별 상세 보고서 이동 (항목 10)"
                subtitle="각 진단 기록의 전체 보고서(Markdown / Text 내보내기 포함)를 바로 확인할 수 있습니다."
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-800 bg-[#0b1220] p-4 min-w-0">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="cyan">기준 기록 (A)</Badge>
                        <span className="text-xs text-slate-400">
                          {FAULT_TYPE_LABELS[comparison.left.faultType]}
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-semibold text-slate-100 break-words">
                        {comparison.left.title}
                      </p>
                      <p className="mt-1 text-xs text-slate-400 font-mono">
                        {formatReportTimestamp(comparison.left.occurredAt)}
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                        <ClipboardCheck className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                        상세 보고서 열기
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<FileText className="w-4 h-4" />}
                        onClick={() => onOpenReport(comparison.left.incidentId)}
                        aria-label={`기준 기록 (A) 보고서 보기: ${comparison.left.title}`}
                      >
                        기준 기록 (A) 보고서 보기
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-800 bg-[#0b1220] p-4 min-w-0">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="warning">대조 기록 (B)</Badge>
                        <span className="text-xs text-slate-400">
                          {FAULT_TYPE_LABELS[comparison.right.faultType]}
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-semibold text-slate-100 break-words">
                        {comparison.right.title}
                      </p>
                      <p className="mt-1 text-xs text-slate-400 font-mono">
                        {formatReportTimestamp(comparison.right.occurredAt)}
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                        <ListChecks className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                        상세 보고서 열기
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<FileText className="w-4 h-4" />}
                        onClick={() => onOpenReport(comparison.right.incidentId)}
                        aria-label={`대조 기록 (B) 보고서 보기: ${comparison.right.title}`}
                      >
                        대조 기록 (B) 보고서 보기
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  );
}
