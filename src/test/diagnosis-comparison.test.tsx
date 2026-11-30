import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { ComparisonPage } from '../features/comparison/ComparisonPage';
import {
  compareDiagnoses,
  evaluateDiagnosis,
  getComparableIncidents,
  getQuestionById,
  validateComparisonSelection,
} from '../engine';
import {
  OBJECT_URL_REVOKE_DELAY_MS,
  buildSafeReportFilename,
  createIncidentRecord,
  downloadIncidentReport,
  downloadReportContent,
  formatReportTimestamp,
  loadIncidents,
  validateDiagnosisResult,
} from '../storage';
import {
  ANSWER_VALUE_LABELS,
  STORAGE_KEYS,
  type AnswerValue,
  type DiagnosisResult,
  type DiagnosticAnswer,
  type FaultType,
  type IncidentRecord,
} from '../types';

function makeAnswer(
  questionId: string,
  value: AnswerValue,
  note?: string,
  answeredAt = '2026-11-26T01:05:00.000Z'
): DiagnosticAnswer {
  const question = getQuestionById(questionId);
  const matchedOption = question?.options.find((opt) => opt.value === value);
  return {
    questionId,
    questionPrompt: question?.prompt ?? questionId,
    value,
    valueLabel: matchedOption?.label ?? ANSWER_VALUE_LABELS[value],
    answeredAt,
    ...(note ? { note } : {}),
  };
}

function buildEvaluatedIncident(options: {
  id: string;
  title: string;
  faultType: FaultType;
  symptomSummary: string;
  answers: DiagnosticAnswer[];
  severity?: IncidentRecord['severity'];
  status?: IncidentRecord['status'];
  occurredAt?: string;
  resolvedAt?: string;
  resolutionMinutes?: number;
  actionNotes?: string;
  isSample?: boolean;
  diagnosisOverrides?: Partial<DiagnosisResult>;
}): IncidentRecord {
  const evaluated = evaluateDiagnosis({
    faultType: options.faultType,
    symptomSummary: options.symptomSummary,
    answers: options.answers,
  });

  const diagnosisResult: DiagnosisResult = {
    ...evaluated,
    ...(options.diagnosisOverrides ?? {}),
  };

  const occurredAt = options.occurredAt ?? '2026-11-26T01:00:00.000Z';
  const status = options.status ?? 'open';
  const resolvedAt = status === 'resolved' ? options.resolvedAt : undefined;
  const resolutionMinutes = status === 'resolved' ? options.resolutionMinutes : options.resolutionMinutes;

  return {
    id: options.id,
    title: options.title,
    faultType: options.faultType,
    severity: options.severity ?? diagnosisResult.suggestedSeverity,
    status,
    symptomSummary: options.symptomSummary,
    userCheckSummary: diagnosisResult.inputSummary.map(
      (a) => `${a.questionPrompt}: ${a.valueLabel}`
    ),
    possibleCauses: diagnosisResult.candidates.map((c) => c.title),
    evidence: diagnosisResult.evidence,
    actionNotes: options.actionNotes ?? '점검 진행 중',
    occurredAt,
    updatedAt: resolvedAt ?? occurredAt,
    ...(resolvedAt !== undefined ? { resolvedAt } : {}),
    ...(resolutionMinutes !== undefined ? { resolutionMinutes } : {}),
    ...(options.isSample !== undefined ? { isSample: options.isSample } : {}),
    diagnosisResult,
  };
}

function buildManualIncident(overrides: Partial<IncidentRecord> = {}): IncidentRecord {
  return {
    id: 'inc-manual-1',
    title: '수동 등록 Wi-Fi 불안정 기록',
    faultType: 'INTERMITTENT_DROP',
    severity: 'medium',
    status: 'open',
    symptomSummary: '회의실 이동 시 간헐적 연결 끊김',
    userCheckSummary: ['수동 확인 기록'],
    possibleCauses: ['AP 로밍 지연'],
    evidence: ['회의실 이동 시 끊김 재현'],
    actionNotes: '현장 점검 예정',
    occurredAt: '2026-11-26T00:30:00.000Z',
    updatedAt: '2026-11-26T00:30:00.000Z',
    ...overrides,
  };
}

const activeUrlRestorers: Array<() => void> = [];

function stubObjectUrlApi(
  createImpl: (obj: Blob | MediaSource) => string = () => 'blob:netdoctor-comparison-mock'
) {
  const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

  const createObjectURL = vi.fn(createImpl);
  const revokeObjectURL = vi.fn();

  Object.defineProperty(URL, 'createObjectURL', {
    value: createObjectURL,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    value: revokeObjectURL,
    configurable: true,
    writable: true,
  });

  activeUrlRestorers.push(() => {
    if (originalCreate) {
      Object.defineProperty(URL, 'createObjectURL', originalCreate);
    } else {
      delete (URL as unknown as Record<string, unknown>).createObjectURL;
    }
    if (originalRevoke) {
      Object.defineProperty(URL, 'revokeObjectURL', originalRevoke);
    } else {
      delete (URL as unknown as Record<string, unknown>).revokeObjectURL;
    }
  });

  return { createObjectURL, revokeObjectURL };
}

function getSidebar(): HTMLElement {
  return screen.getByRole('complementary', { name: '주요 내비게이션' });
}

describe('Diagnosis Comparison & Final Hardening Suite (feature/diagnosis-comparison)', () => {
  afterEach(() => {
    vi.useRealTimers();
    while (activeUrlRestorers.length > 0) {
      const restore = activeUrlRestorers.pop();
      restore?.();
    }
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. Same fault-type comparison accuracy
  // =========================================================================
  describe('Same fault-type comparison accuracy (DNS_ERROR vs DNS_ERROR)', () => {
    it('aligns canonical answer rows with exact differs flags, computes diffs, and never fabricates unresolved resolutionMinutes', () => {
      const dnsLeft = buildEvaluatedIncident({
        id: 'inc-dns-left',
        title: '오전 전체 도메인 DNS 해석 실패',
        faultType: 'DNS_ERROR',
        symptomSummary: '모든 외부 사이트 도메인 접속 불가, ping 8.8.8.8은 정상',
        severity: 'high',
        status: 'resolved',
        occurredAt: '2026-11-26T01:00:00.000Z',
        resolvedAt: '2026-11-26T01:25:00.000Z',
        resolutionMinutes: 25,
        answers: [
          makeAnswer('dns_ip_ok', 'yes', 'ping 8.8.8.8 정상'),
          makeAnswer('dns_all_domains', 'yes'),
          makeAnswer('dns_alt_server', 'yes'),
        ],
        diagnosisOverrides: {
          additionalChecksNeeded: [
            '공통 점검: 사내 DNS 정책 공지 확인',
            '좌측 전용: DHCP 옵션 6 DNS 주소 확인',
          ],
        },
      });

      const dnsRight = buildEvaluatedIncident({
        id: 'inc-dns-right',
        title: '오후 특정 사내 포털 DNS 오류',
        faultType: 'DNS_ERROR',
        symptomSummary: '특정 사내 위키 도메인만 이름 해석 실패',
        severity: 'medium',
        status: 'open',
        occurredAt: '2026-11-26T04:00:00.000Z',
        // Intentionally inject a stray number on an unresolved record to verify compareDiagnoses strips it
        resolutionMinutes: 99,
        answers: [
          makeAnswer('dns_ip_ok', 'yes', 'ping 8.8.8.8 정상'),
          makeAnswer('dns_all_domains', 'no'),
          makeAnswer('dns_cache_or_hosts', 'yes'),
        ],
        diagnosisOverrides: {
          additionalChecksNeeded: [
            '공통 점검: 사내 DNS 정책 공지 확인',
            '우측 전용: hosts 파일 수동 항목 점검',
          ],
        },
      });

      const result = compareDiagnoses(dnsLeft, dnsRight);
      expect(result).not.toBeNull();
      if (!result) return;

      expect(result.sameFaultType).toBe(true);
      expect(result.severityDiffers).toBe(true);
      expect(result.statusDiffers).toBe(true);
      expect(result.resolutionTimeDiffers).toBe(true);

      // Actual measured resolution time vs undefined (never fabricated for unresolved record)
      expect(result.left.resolutionMinutes).toBe(25);
      expect(result.right.resolutionMinutes).toBeUndefined();

      // Aligned answer rows in canonical question order
      const rowById = new Map(result.answerRows.map((row) => [row.questionId, row]));
      expect(rowById.get('dns_ip_ok')).toMatchObject({
        leftAnswer: '예 (ping 8.8.8.8 정상)',
        rightAnswer: '예 (ping 8.8.8.8 정상)',
        differs: false,
      });
      expect(rowById.get('dns_all_domains')).toMatchObject({
        leftAnswer: '예',
        rightAnswer: '아니오',
        differs: true,
      });
      expect(rowById.get('dns_alt_server')).toMatchObject({
        leftAnswer: '예',
        rightAnswer: null,
        differs: true,
      });
      expect(rowById.get('dns_cache_or_hosts')).toMatchObject({
        leftAnswer: null,
        rightAnswer: '예',
        differs: true,
      });

      // Causes diff accuracy
      expect(
        result.causesDiff.common.length + result.causesDiff.leftOnly.length
      ).toBeGreaterThanOrEqual(1);
      expect(
        result.causesDiff.common.length + result.causesDiff.rightOnly.length
      ).toBeGreaterThanOrEqual(1);
      expect(result.causesDiff.leftOnly.length + result.causesDiff.rightOnly.length).toBeGreaterThan(
        0
      );

      // Evidence diff accuracy
      expect(result.evidenceDiff.common.length).toBeGreaterThanOrEqual(1);
      expect(result.evidenceDiff.leftOnly.length).toBeGreaterThanOrEqual(1);
      expect(result.evidenceDiff.rightOnly.length).toBeGreaterThanOrEqual(1);

      // Additional checks diff accuracy
      expect(result.additionalChecksDiff.common).toEqual(['공통 점검: 사내 DNS 정책 공지 확인']);
      expect(result.additionalChecksDiff.leftOnly).toEqual([
        '좌측 전용: DHCP 옵션 6 DNS 주소 확인',
      ]);
      expect(result.additionalChecksDiff.rightOnly).toEqual([
        '우측 전용: hosts 파일 수동 항목 점검',
      ]);

      // Commonalities and differences summaries
      expect(result.commonalities.some((line) => line.includes('DNS 오류'))).toBe(true);
      expect(result.commonalities.some((line) => line.includes('1개 항목의 응답이 일치'))).toBe(
        true
      );
      expect(result.differences.some((line) => line.includes('심각도가 다릅니다'))).toBe(true);
      expect(result.differences.some((line) => line.includes('해결 상태가 다릅니다'))).toBe(true);
      expect(result.differences.some((line) => line.includes('25분') && line.includes('미측정'))).toBe(
        true
      );
    });
  });

  // =========================================================================
  // 2. Cross fault-type comparison accuracy
  // =========================================================================
  describe('Cross fault-type comparison accuracy (DNS_ERROR vs VPN_FAILURE)', () => {
    it('separates answer rows independently without false matching and surfaces explicit cross-type score notice', () => {
      const dnsRecord = buildEvaluatedIncident({
        id: 'inc-cross-dns',
        title: 'DNS 리졸버 지연 장애',
        faultType: 'DNS_ERROR',
        symptomSummary: '도메인 이름 해석 지연',
        severity: 'high',
        status: 'resolved',
        occurredAt: '2026-11-26T02:00:00.000Z',
        resolvedAt: '2026-11-26T02:20:00.000Z',
        resolutionMinutes: 20,
        answers: [
          makeAnswer('dns_ip_ok', 'yes'),
          makeAnswer('dns_all_domains', 'yes'),
          makeAnswer('dns_alt_server', 'yes'),
        ],
      });

      const vpnRecord = buildEvaluatedIncident({
        id: 'inc-cross-vpn',
        title: '재택 VPN 터널 수립 실패',
        faultType: 'VPN_FAILURE',
        symptomSummary: '일반 인터넷은 정상이나 VPN 서버 포트 접속 시간 초과',
        severity: 'critical',
        status: 'in_progress',
        occurredAt: '2026-11-26T05:00:00.000Z',
        answers: [
          makeAnswer('vpn_base_internet', 'yes'),
          makeAnswer('vpn_other_network', 'no'),
          makeAnswer('vpn_port_check', 'yes'),
        ],
      });

      const result = compareDiagnoses(dnsRecord, vpnRecord);
      expect(result).not.toBeNull();
      if (!result) return;

      expect(result.sameFaultType).toBe(false);
      expect(result.answerRows).toHaveLength(
        result.left.inputSummary.length + result.right.inputSummary.length
      );

      // Every row must be strictly one-sided (zero false cross-type matching)
      const leftRows = result.answerRows.slice(0, result.left.inputSummary.length);
      const rightRows = result.answerRows.slice(result.left.inputSummary.length);
      for (const row of leftRows) {
        expect(row.leftAnswer).not.toBeNull();
        expect(row.rightAnswer).toBeNull();
        expect(row.differs).toBe(true);
      }
      for (const row of rightRows) {
        expect(row.leftAnswer).toBeNull();
        expect(row.rightAnswer).not.toBeNull();
        expect(row.differs).toBe(true);
      }

      // Explicit cross-type score non-comparability notice
      expect(result.scoreComparisonNotice).toMatch(/직접 우열이나 확률을 비교하지 않습니다/);
      expect(result.comparisonScopeNotice).toContain('서로 다른 장애 유형');

      // No fabricated metrics on unresolved record
      expect(result.left.resolutionMinutes).toBe(20);
      expect(result.right.resolutionMinutes).toBeUndefined();

      // Render ComparisonPage to verify UI shows cross-type warning & non-fabricated duration
      render(
        <ComparisonPage
          incidents={[vpnRecord, dnsRecord]}
          onStartDiagnosis={vi.fn()}
          onOpenHistory={vi.fn()}
          onOpenReport={vi.fn()}
        />
      );

      expect(
        screen.getByText(/서로 다른 장애 유형 비교 안내 — 점수 직접 우열·확률 비교 금지/)
      ).toBeInTheDocument();
      expect(screen.getAllByText(/유형 간 직접 비교 제외/).length).toBeGreaterThan(0);
      expect(screen.getByText('미해결 / 미기록')).toBeInTheDocument();
      expect(screen.getByText('20분')).toBeInTheDocument();
    });
  });

  // =========================================================================
  // 3. Duplicate selection blocking
  // =========================================================================
  describe('Duplicate selection blocking', () => {
    it('blocks duplicate selection in engine validation and displays warning alert without comparison table in UI', async () => {
      const user = userEvent.setup();

      const dnsEval = evaluateDiagnosis({
        faultType: 'DNS_ERROR',
        symptomSummary: 'DNS 해석 오류 A',
        answers: [
          makeAnswer('dns_ip_ok', 'yes'),
          makeAnswer('dns_all_domains', 'yes'),
          makeAnswer('dns_alt_server', 'yes'),
        ],
      });
      const vpnEval = evaluateDiagnosis({
        faultType: 'VPN_FAILURE',
        symptomSummary: 'VPN 연결 오류 B',
        answers: [
          makeAnswer('vpn_base_internet', 'yes'),
          makeAnswer('vpn_other_network', 'no'),
          makeAnswer('vpn_port_check', 'yes'),
        ],
      });

      const recA = createIncidentRecord({
        title: '비교 대상 기록 A',
        faultType: 'DNS_ERROR',
        severity: 'high',
        status: 'resolved',
        symptomSummary: 'DNS 해석 오류 A',
        userCheckSummary: ['ping 8.8.8.8 정상'],
        possibleCauses: dnsEval.candidates.map((c) => c.title),
        evidence: dnsEval.evidence,
        actionNotes: '해결 완료',
        occurredAt: '2026-11-26T01:00:00.000Z',
        resolvedAt: '2026-11-26T01:15:00.000Z',
        diagnosisResult: dnsEval,
      });
      const recB = createIncidentRecord({
        title: '비교 대상 기록 B',
        faultType: 'VPN_FAILURE',
        severity: 'medium',
        status: 'open',
        symptomSummary: 'VPN 연결 오류 B',
        userCheckSummary: ['일반 인터넷 정상'],
        possibleCauses: vpnEval.candidates.map((c) => c.title),
        evidence: vpnEval.evidence,
        actionNotes: '확인 중',
        occurredAt: '2026-11-26T02:00:00.000Z',
        diagnosisResult: vpnEval,
      });
      expect(recA).not.toBeNull();
      expect(recB).not.toBeNull();
      if (!recA || !recB) return;

      // Engine-level duplicate validation
      const dupValidation = validateComparisonSelection([recA, recB], recA.id, recA.id);
      expect(dupValidation.valid).toBe(false);
      expect(dupValidation.errorCode).toBe('DUPLICATE_SELECTION');
      expect(compareDiagnoses(recA, recA)).toBeNull();

      // Engine-level missing selection & missing diagnosis data validation
      const missingSel = validateComparisonSelection([recA, recB], recA.id, '');
      expect(missingSel.valid).toBe(false);
      expect(missingSel.errorCode).toBe('MISSING_SELECTION');

      const manualRec = buildManualIncident({ id: 'inc-manual-only' });
      const missingData = validateComparisonSelection(
        [recA, recB, manualRec],
        recA.id,
        manualRec.id
      );
      expect(missingData.valid).toBe(false);
      expect(missingData.errorCode).toBe('MISSING_DIAGNOSIS_DATA');

      // UI-level via <App />
      render(<App />);
      await user.click(within(getSidebar()).getByRole('button', { name: /진단 비교/ }));

      const leftSelect = screen.getByLabelText('기준 기록 (A)') as HTMLSelectElement;
      const rightSelect = screen.getByLabelText('대조 기록 (B)') as HTMLSelectElement;

      // Initially valid auto-selection renders comparison table
      expect(screen.getByText('기본 장애 정보 좌우 비교 (항목 1~5)')).toBeInTheDocument();

      // Select identical ID in both dropdowns
      await user.selectOptions(rightSelect, leftSelect.value);

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('동일한 진단 기록은 중복 비교할 수 없습니다');
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      expect(screen.queryByText('기본 장애 정보 좌우 비교 (항목 1~5)')).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /기준 기록 \(A\)와 대조 기록 \(B\) 위치 바꾸기/ })
      ).toBeDisabled();
    });
  });

  // =========================================================================
  // 4. Insufficient comparable records handling
  // =========================================================================
  describe('Insufficient comparable records handling', () => {
    it('returns INSUFFICIENT_RECORDS for 0 records and displays clear guidance + CTA buttons in UI', async () => {
      const user = userEvent.setup();

      const emptyValidation = validateComparisonSelection([], '', '');
      expect(emptyValidation.valid).toBe(false);
      expect(emptyValidation.errorCode).toBe('INSUFFICIENT_RECORDS');

      render(<App />);
      await user.click(within(getSidebar()).getByRole('button', { name: /진단 비교/ }));

      expect(screen.getByRole('alert')).toHaveTextContent(
        '비교 가능한 진단 기록이 부족합니다 (현재 0건 / 최소 2건 필요)'
      );
      expect(screen.getByText('비교할 진단 기록이 아직 없습니다')).toBeInTheDocument();

      const startDiagnosisBtn = screen.getByRole('button', { name: '진단 마법사 시작' });
      const openHistoryBtn = screen.getByRole('button', { name: '장애 이력 보기' });
      expect(startDiagnosisBtn).toBeInTheDocument();
      expect(openHistoryBtn).toBeInTheDocument();

      await user.click(startDiagnosisBtn);
      expect(screen.getByRole('heading', { name: '대화형 네트워크 장애 진단' })).toBeInTheDocument();
    });

    it('excludes manual records without diagnosisResult and shows 1-record guidance + CTA navigation', async () => {
      const user = userEvent.setup();

      const dnsEval = evaluateDiagnosis({
        faultType: 'DNS_ERROR',
        symptomSummary: 'DNS 단일 진단 기록',
        answers: [makeAnswer('dns_ip_ok', 'yes'), makeAnswer('dns_all_domains', 'yes')],
      });

      const comparableOne = createIncidentRecord({
        title: '진단 완료 기록 1건',
        faultType: 'DNS_ERROR',
        severity: 'high',
        status: 'open',
        symptomSummary: 'DNS 단일 진단 기록',
        userCheckSummary: ['ping 8.8.8.8 정상'],
        possibleCauses: dnsEval.candidates.map((c) => c.title),
        evidence: dnsEval.evidence,
        actionNotes: '점검 중',
        diagnosisResult: dnsEval,
      });
      const manualOne = createIncidentRecord({
        title: '수동 등록 기록 1',
        faultType: 'SLOW_NETWORK',
        severity: 'low',
        status: 'open',
        symptomSummary: '속도 저하 수동 메모',
        userCheckSummary: ['수동 확인'],
        possibleCauses: ['무선 간섭'],
        evidence: ['속도 체감 저하'],
        actionNotes: '확인 예정',
      });
      const manualTwo = createIncidentRecord({
        title: '수동 등록 기록 2',
        faultType: 'NO_INTERNET',
        severity: 'medium',
        status: 'open',
        symptomSummary: '유선 케이블 점검 메모',
        userCheckSummary: ['수동 확인'],
        possibleCauses: ['케이블 접촉 불량'],
        evidence: ['링크 LED 소등'],
        actionNotes: '케이블 교체 예정',
      });

      expect(comparableOne).not.toBeNull();
      expect(manualOne).not.toBeNull();
      expect(manualTwo).not.toBeNull();

      const allRecords = loadIncidents();
      expect(allRecords).toHaveLength(3);
      expect(getComparableIncidents(allRecords)).toHaveLength(1);

      const oneValidation = validateComparisonSelection(allRecords, comparableOne!.id, '');
      expect(oneValidation.valid).toBe(false);
      expect(oneValidation.errorCode).toBe('INSUFFICIENT_RECORDS');

      render(<App />);
      await user.click(within(getSidebar()).getByRole('button', { name: /진단 비교/ }));

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(
        '비교 가능한 진단 기록이 부족합니다 (현재 1건 / 최소 2건 필요)'
      );
      expect(alert).toHaveTextContent(
        '수동 등록된 기록 2건은 진단 응답 데이터가 없어 비교 대상에서 제외됩니다.'
      );
      expect(screen.getByText('비교 가능한 진단 기록이 1건뿐입니다')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: '장애 이력 보기' }));
      expect(screen.getByText('수동 등록 기록 1')).toBeInTheDocument();
    });
  });

  // =========================================================================
  // 5. Reset, Swap, Quick Reselect & Report Jump via <App />
  // =========================================================================
  describe('ComparisonPage controls & App navigation workflow', () => {
    it('supports auto-select latest 2, swap, reset ("비교 초기화"), quick reselect ("최근 2건 자동 선택"), and report jump ("보고서 보기")', async () => {
      const user = userEvent.setup();

      const evalOld = evaluateDiagnosis({
        faultType: 'NO_INTERNET',
        symptomSummary: '구형 장애 기록',
        answers: [makeAnswer('ni_link', 'no')],
      });
      const evalSecond = evaluateDiagnosis({
        faultType: 'DNS_ERROR',
        symptomSummary: '두 번째 최신 DNS 기록',
        answers: [makeAnswer('dns_ip_ok', 'yes'), makeAnswer('dns_all_domains', 'no')],
      });
      const evalLatest = evaluateDiagnosis({
        faultType: 'DNS_ERROR',
        symptomSummary: '가장 최신 DNS 기록',
        answers: [
          makeAnswer('dns_ip_ok', 'yes'),
          makeAnswer('dns_all_domains', 'yes'),
          makeAnswer('dns_alt_server', 'yes'),
        ],
      });

      const oldRec = createIncidentRecord({
        title: '가장 오래된 기록',
        faultType: 'NO_INTERNET',
        severity: 'medium',
        status: 'resolved',
        symptomSummary: '구형 장애 기록',
        userCheckSummary: ['링크 끊김'],
        possibleCauses: evalOld.candidates.map((c) => c.title),
        evidence: evalOld.evidence,
        actionNotes: '케이블 재연결',
        occurredAt: '2026-11-24T01:00:00.000Z',
        resolvedAt: '2026-11-24T01:10:00.000Z',
        diagnosisResult: evalOld,
      });
      const secondRec = createIncidentRecord({
        title: '두 번째 최신 DNS 장애',
        faultType: 'DNS_ERROR',
        severity: 'medium',
        status: 'open',
        symptomSummary: '두 번째 최신 DNS 기록',
        userCheckSummary: ['ping 정상'],
        possibleCauses: evalSecond.candidates.map((c) => c.title),
        evidence: evalSecond.evidence,
        actionNotes: '조사 중',
        occurredAt: '2026-11-25T03:00:00.000Z',
        diagnosisResult: evalSecond,
      });
      const latestRec = createIncidentRecord({
        title: '가장 최신 DNS 장애',
        faultType: 'DNS_ERROR',
        severity: 'high',
        status: 'resolved',
        symptomSummary: '가장 최신 DNS 기록',
        userCheckSummary: ['ping 정상', '대체 DNS 정상'],
        possibleCauses: evalLatest.candidates.map((c) => c.title),
        evidence: evalLatest.evidence,
        actionNotes: 'DNS 서버 변경 완료',
        occurredAt: '2026-11-26T06:00:00.000Z',
        resolvedAt: '2026-11-26T06:20:00.000Z',
        diagnosisResult: evalLatest,
      });

      expect(oldRec).not.toBeNull();
      expect(secondRec).not.toBeNull();
      expect(latestRec).not.toBeNull();
      if (!secondRec || !latestRec) return;

      render(<App />);
      await user.click(within(getSidebar()).getByRole('button', { name: /진단 비교/ }));

      const leftSelect = screen.getByLabelText('기준 기록 (A)') as HTMLSelectElement;
      const rightSelect = screen.getByLabelText('대조 기록 (B)') as HTMLSelectElement;

      // Auto-selects latest 2 records newest-first
      expect(leftSelect.value).toBe(latestRec.id);
      expect(rightSelect.value).toBe(secondRec.id);
      expect(screen.getByRole('table')).toBeInTheDocument();

      // Swap A <-> B
      await user.click(
        screen.getByRole('button', { name: /기준 기록 \(A\)와 대조 기록 \(B\) 위치 바꾸기/ })
      );
      expect(leftSelect.value).toBe(secondRec.id);
      expect(rightSelect.value).toBe(latestRec.id);

      // Reset ("비교 초기화") clears selection and hides comparison table
      await user.click(screen.getByRole('button', { name: '비교 초기화' }));
      expect(leftSelect.value).toBe('');
      expect(rightSelect.value).toBe('');
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      expect(screen.getByText('비교할 두 진단 기록을 선택해 주세요')).toBeInTheDocument();

      // Quick reselect ("최근 2건 자동 선택") restores latest 2 records & comparison table
      const autoSelectButtons = screen.getAllByRole('button', { name: '최근 2건 자동 선택' });
      await user.click(autoSelectButtons[0]);
      expect(leftSelect.value).toBe(latestRec.id);
      expect(rightSelect.value).toBe(secondRec.id);
      expect(screen.getByRole('table')).toBeInTheDocument();

      // Report jump for Record A ("기준 기록 (A) 보고서 보기")
      await user.click(
        screen.getByRole('button', { name: new RegExp(`기준 기록 \\(A\\) 보고서 보기`) })
      );
      expect(
        within(screen.getByRole('main')).getByRole('heading', { name: '장애 보고서 생성' })
      ).toBeInTheDocument();
      const reportSelect = screen.getByLabelText('보고서 대상 장애 이력 선택') as HTMLSelectElement;
      expect(reportSelect.value).toBe(latestRec.id);

      // Navigate back to Comparison and jump to Record B report
      await user.click(within(getSidebar()).getByRole('button', { name: /진단 비교/ }));
      await user.click(
        screen.getByRole('button', { name: new RegExp(`대조 기록 \\(B\\) 보고서 보기`) })
      );
      const reportSelectB = screen.getByLabelText('보고서 대상 장애 이력 선택') as HTMLSelectElement;
      expect(reportSelectB.value).toBe(secondRec.id);
    });
  });

  // =========================================================================
  // 6. Deep validateDiagnosisResult schema validation & corrupted storage resilience
  // =========================================================================
  describe('Deep validateDiagnosisResult schema validation & corrupted LocalStorage resilience', () => {
    function createValidRawDiagnosis(): Record<string, unknown> {
      const evaluated = evaluateDiagnosis({
        faultType: 'DNS_ERROR',
        symptomSummary: '사내 위키 도메인 해석 실패',
        answers: [
          makeAnswer('dns_ip_ok', 'yes'),
          makeAnswer('dns_all_domains', 'yes'),
          makeAnswer('dns_alt_server', 'yes'),
        ],
      });
      return JSON.parse(JSON.stringify(evaluated)) as Record<string, unknown>;
    }

    it('rejects non-plain objects, missing required arrays, invalid enums, and embedded credentials', () => {
      // Non-plain objects
      for (const bad of [null, undefined, 'string', 42, true, []]) {
        expect(validateDiagnosisResult(bad)).toBeNull();
      }

      // Missing or non-array required arrays
      const requiredArrays = [
        'candidates',
        'inputSummary',
        'evidence',
        'recommendedCheckOrder',
        'safeResolutions',
        'additionalChecksNeeded',
      ] as const;

      for (const field of requiredArrays) {
        const missing = createValidRawDiagnosis();
        delete missing[field];
        expect(validateDiagnosisResult(missing)).toBeNull();

        const wrongType = createValidRawDiagnosis();
        wrongType[field] = 'not-an-array';
        expect(validateDiagnosisResult(wrongType)).toBeNull();
      }

      // Invalid enum values & invalid primitive fields
      const badFault = createValidRawDiagnosis();
      badFault.faultType = 'INVALID_FAULT_TYPE';
      expect(validateDiagnosisResult(badFault)).toBeNull();

      const badSeverity = createValidRawDiagnosis();
      badSeverity.suggestedSeverity = 'ultra';
      expect(validateDiagnosisResult(badSeverity)).toBeNull();

      const badTimestamp = createValidRawDiagnosis();
      badTimestamp.completedAt = 'not-an-iso-date';
      expect(validateDiagnosisResult(badTimestamp)).toBeNull();

      const badConclusive = createValidRawDiagnosis();
      badConclusive.isConclusive = 'yes';
      expect(validateDiagnosisResult(badConclusive)).toBeNull();

      // Credentials embedded inside nested DiagnosisResult fields
      const credInSymptom = createValidRawDiagnosis();
      credInSymptom.userSymptomSummary = '연결 오류 password=SuperSecret123';
      expect(validateDiagnosisResult(credInSymptom)).toBeNull();

      const credInAnswerNote = createValidRawDiagnosis();
      (credInAnswerNote.inputSummary as Array<Record<string, unknown>>)[0].note =
        'Bearer eyJhbGciOiJIUzI1NiJ9.secret.token';
      expect(validateDiagnosisResult(credInAnswerNote)).toBeNull();

      const credInEvidence = createValidRawDiagnosis();
      credInEvidence.evidence = ['헤더 확인 중 api_key=sk_live_123456 발견'];
      expect(validateDiagnosisResult(credInEvidence)).toBeNull();

      const credInCandidate = createValidRawDiagnosis();
      (credInCandidate.candidates as Array<Record<string, unknown>>)[0].explanation =
        '-----BEGIN RSA PRIVATE KEY----- leaked';
      expect(validateDiagnosisResult(credInCandidate)).toBeNull();
    });

    it('strips prototype-pollution keys (__proto__, constructor, prototype) safely without polluting Object.prototype', () => {
      const base = createValidRawDiagnosis();
      const rawJson = JSON.stringify(base).replace(
        /^\{/,
        '{"__proto__":{"polluted":true},"constructor":{"prototype":{"hacked":true}},"prototype":{"x":1},'
      );
      const parsed = JSON.parse(rawJson) as unknown;

      const validated = validateDiagnosisResult(parsed);
      expect(validated).not.toBeNull();
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(({} as Record<string, unknown>).hacked).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(validated, 'constructor')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(validated, 'prototype')).toBe(false);
    });

    it('strips corrupted diagnosisResult while preserving valid outer IncidentRecord in loadIncidents() and ComparisonPage', async () => {
      const user = userEvent.setup();

      const validDiag = createValidRawDiagnosis();
      const corruptedMissingArray = createValidRawDiagnosis();
      delete corruptedMissingArray.candidates;

      const corruptedWithCredential = createValidRawDiagnosis();
      corruptedWithCredential.evidence = ['비밀번호: exposed-secret-999'];

      const storedPayload = [
        {
          id: 'inc-valid-diag',
          title: '정상 진단 결과 포함 이력',
          faultType: 'DNS_ERROR',
          severity: 'high',
          status: 'open',
          symptomSummary: '도메인 해석 실패',
          userCheckSummary: ['ping 8.8.8.8 정상'],
          possibleCauses: ['기본 DNS 서버 응답 오류'],
          evidence: ['외부 IP 통신 정상'],
          actionNotes: '점검 중',
          occurredAt: '2026-11-26T03:00:00.000Z',
          updatedAt: '2026-11-26T03:00:00.000Z',
          diagnosisResult: validDiag,
        },
        {
          id: 'inc-corrupted-diag-schema',
          title: '진단 스키마 손상 외곽 정상 이력',
          faultType: 'VPN_FAILURE',
          severity: 'medium',
          status: 'open',
          symptomSummary: 'VPN 연결 타임아웃',
          userCheckSummary: ['일반 인터넷 정상'],
          possibleCauses: ['포트 차단'],
          evidence: ['포트 응답 없음'],
          actionNotes: '재확인 예정',
          occurredAt: '2026-11-26T02:00:00.000Z',
          updatedAt: '2026-11-26T02:00:00.000Z',
          diagnosisResult: corruptedMissingArray,
        },
        {
          id: 'inc-corrupted-diag-cred',
          title: '진단 내 민감정보 포함 외곽 정상 이력',
          faultType: 'SLOW_NETWORK',
          severity: 'low',
          status: 'open',
          symptomSummary: '회의실 Wi-Fi 속도 저하',
          userCheckSummary: ['무선 연결 확인'],
          possibleCauses: ['채널 간섭'],
          evidence: ['원거리 속도 저하'],
          actionNotes: '모니터링 중',
          occurredAt: '2026-11-26T01:00:00.000Z',
          updatedAt: '2026-11-26T01:00:00.000Z',
          diagnosisResult: corruptedWithCredential,
        },
      ];

      window.localStorage.setItem(STORAGE_KEYS.INCIDENTS, JSON.stringify(storedPayload));

      const loaded = loadIncidents();
      expect(loaded).toHaveLength(3);

      const validLoaded = loaded.find((r) => r.id === 'inc-valid-diag');
      const strippedSchema = loaded.find((r) => r.id === 'inc-corrupted-diag-schema');
      const strippedCred = loaded.find((r) => r.id === 'inc-corrupted-diag-cred');

      expect(validLoaded?.diagnosisResult).toBeDefined();
      expect(strippedSchema).toBeDefined();
      expect(strippedSchema?.title).toBe('진단 스키마 손상 외곽 정상 이력');
      expect(strippedSchema?.diagnosisResult).toBeUndefined();
      expect(strippedCred).toBeDefined();
      expect(strippedCred?.title).toBe('진단 내 민감정보 포함 외곽 정상 이력');
      expect(strippedCred?.diagnosisResult).toBeUndefined();

      // ComparisonPage must render cleanly without crashing and count only 1 comparable record
      render(<App />);
      await user.click(within(getSidebar()).getByRole('button', { name: /진단 비교/ }));

      expect(screen.getByRole('alert')).toHaveTextContent(
        '비교 가능한 진단 기록이 부족합니다 (현재 1건 / 최소 2건 필요)'
      );
      expect(screen.getByRole('alert')).toHaveTextContent(
        '수동 등록된 기록 2건은 진단 응답 데이터가 없어 비교 대상에서 제외됩니다.'
      );
    });
  });

  // =========================================================================
  // 7. Object URL deferred revocation on success vs immediate revocation on failure
  // =========================================================================
  describe('Object URL deferred revocation (success) vs immediate revocation (failure)', () => {
    it('defers URL.revokeObjectURL until OBJECT_URL_REVOKE_DELAY_MS on successful download', () => {
      vi.useFakeTimers();
      expect(OBJECT_URL_REVOKE_DELAY_MS).toBe(1000);

      const fakeUrl = 'blob:http://localhost/netdoctor-deferred-ok';
      const { createObjectURL, revokeObjectURL } = stubObjectUrlApi(() => fakeUrl);
      const clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => {});

      const result = downloadReportContent(
        '# NetDoctor 보고서\n지연 해제 검증',
        'netdoctor-report-deferred-20261126.md',
        'markdown'
      );

      expect(result.ok).toBe(true);
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(document.querySelector('a[download]')).toBeNull();

      // Must NOT revoke synchronously
      expect(revokeObjectURL).not.toHaveBeenCalled();

      // Still NOT revoked at OBJECT_URL_REVOKE_DELAY_MS - 1
      vi.advanceTimersByTime(OBJECT_URL_REVOKE_DELAY_MS - 1);
      expect(revokeObjectURL).not.toHaveBeenCalled();

      // Revoked exactly once at OBJECT_URL_REVOKE_DELAY_MS
      vi.advanceTimersByTime(1);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith(fakeUrl);
    });

    it('revokes URL.revokeObjectURL immediately (before any timer fires) when anchor.click() throws', () => {
      vi.useFakeTimers();

      const fakeUrl = 'blob:http://localhost/netdoctor-immediate-fail';
      const { createObjectURL, revokeObjectURL } = stubObjectUrlApi(() => fakeUrl);
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
        throw new Error('Click blocked by browser');
      });

      const incident = buildManualIncident({
        id: 'inc-dl-fail',
        title: '다운로드 실패 테스트',
      });
      const result = downloadIncidentReport(incident, 'text');

      expect(result.ok).toBe(false);
      expect(result.error).toContain('Click blocked by browser');
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(document.querySelector('a[download]')).toBeNull();

      // Immediately revoked synchronously without advancing timers
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith(fakeUrl);

      // Advancing timers must not trigger a duplicate revoke
      vi.advanceTimersByTime(OBJECT_URL_REVOKE_DELAY_MS * 2);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    });
  });

  // =========================================================================
  // 8. Local-date filename consistency
  // =========================================================================
  describe('Local-date filename consistency (buildSafeReportFilename vs formatReportTimestamp)', () => {
    it('produces the exact same local YYYYMMDD calendar date as formatReportTimestamp across UTC-midnight edge timestamps', () => {
      const edgeTimestamps = [
        '2026-11-26T16:30:00.000Z',
        '2026-11-26T15:00:00.000Z',
        '2026-11-26T00:00:00.000Z',
        '2026-12-31T16:00:00.000Z',
        '2026-01-01T00:05:00.000Z',
      ];

      for (const occurredAt of edgeTimestamps) {
        const formattedLocal = formatReportTimestamp(occurredAt);
        const datePrefixMatch = formattedLocal.match(/^(\d{4})-(\d{2})-(\d{2})\s/);
        expect(datePrefixMatch).not.toBeNull();
        const expectedLocalYyyymmdd = `${datePrefixMatch![1]}${datePrefixMatch![2]}${datePrefixMatch![3]}`;

        const mdFilename = buildSafeReportFilename(
          { title: '심야 장애 점검', faultType: 'DNS_ERROR', occurredAt },
          'markdown'
        );
        const txtFilename = buildSafeReportFilename(
          { title: '심야 장애 점검', faultType: 'DNS_ERROR', occurredAt },
          'text'
        );

        expect(mdFilename).toBe(`netdoctor-report-심야-장애-점검-${expectedLocalYyyymmdd}.md`);
        expect(txtFilename).toBe(`netdoctor-report-심야-장애-점검-${expectedLocalYyyymmdd}.txt`);
      }
    });
  });

  // =========================================================================
  // 9. XSS & credential defense on ComparisonPage
  // =========================================================================
  describe('XSS & credential defense on ComparisonPage', () => {
    it('renders malicious <script> and <img onerror> payloads strictly as escaped text with zero executable elements', async () => {
      const user = userEvent.setup();

      const xssTitleA = '<script>alert("xss-A")</script> DNS 점검';
      const xssSymptomA = '<img src=x onerror=alert(1)> 도메인 해석 실패';
      const xssTitleB = '<img src=x onerror=alert("xss-B")> VPN 점검';
      const xssSymptomB = '<script>document.cookie</script> VPN 터널 실패';

      const evalA = evaluateDiagnosis({
        faultType: 'DNS_ERROR',
        symptomSummary: xssSymptomA,
        answers: [
          makeAnswer('dns_ip_ok', 'yes', '<script>alert("note-A")</script>'),
          makeAnswer('dns_all_domains', 'yes'),
        ],
      });
      const evalB = evaluateDiagnosis({
        faultType: 'VPN_FAILURE',
        symptomSummary: xssSymptomB,
        answers: [
          makeAnswer('vpn_base_internet', 'yes', '<img src=x onerror=alert("note-B")>'),
          makeAnswer('vpn_other_network', 'no'),
        ],
      });

      const createdA = createIncidentRecord({
        title: xssTitleA,
        faultType: 'DNS_ERROR',
        severity: 'high',
        status: 'open',
        symptomSummary: xssSymptomA,
        userCheckSummary: ['<script>evil()</script>'],
        possibleCauses: evalA.candidates.map((c) => c.title),
        evidence: [...evalA.evidence, '<img src=x onerror=alert("ev-A")>'],
        actionNotes: '점검 중',
        occurredAt: '2026-11-26T01:00:00.000Z',
        diagnosisResult: {
          ...evalA,
          evidence: [...evalA.evidence, '<img src=x onerror=alert("ev-A")>'],
          additionalChecksNeeded: ['<script>alert("chk-A")</script>'],
        },
      });

      const createdB = createIncidentRecord({
        title: xssTitleB,
        faultType: 'VPN_FAILURE',
        severity: 'medium',
        status: 'open',
        symptomSummary: xssSymptomB,
        userCheckSummary: ['<img src=x onerror=alert(2)>'],
        possibleCauses: evalB.candidates.map((c) => c.title),
        evidence: [...evalB.evidence, '<script>alert("ev-B")</script>'],
        actionNotes: '점검 중',
        occurredAt: '2026-11-26T02:00:00.000Z',
        diagnosisResult: {
          ...evalB,
          evidence: [...evalB.evidence, '<script>alert("ev-B")</script>'],
          additionalChecksNeeded: ['<img src=x onerror=alert("chk-B")>'],
        },
      });

      expect(createdA).not.toBeNull();
      expect(createdB).not.toBeNull();

      render(<App />);
      await user.click(within(getSidebar()).getByRole('button', { name: /진단 비교/ }));

      expect(screen.getByRole('table')).toBeInTheDocument();
      expect(document.querySelectorAll('script')).toHaveLength(0);
      expect(document.querySelectorAll('[onerror]')).toHaveLength(0);

      // Escaped payloads must appear harmlessly as plain text
      expect(screen.getAllByText(/<script>alert\("xss-A"\)<\/script>/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/<img src=x onerror=alert\(1\)>/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/<script>alert\("note-A"\)<\/script>/).length).toBeGreaterThan(0);
      expect(
        screen.getAllByText(/<img src=x onerror=alert\("note-B"\)>/).length
      ).toBeGreaterThan(0);
    });
  });
});
