export {
  DIAGNOSTIC_QUESTIONS,
  getEstimatedMaxSteps,
  getInitialQuestion,
  getNextQuestion,
  getQuestionById,
  getQuestionsForFaultType,
} from './questions';

export { evaluateDiagnosis } from './evaluator';
export type { EvaluateDiagnosisInput } from './evaluator';

export {
  compareDiagnoses,
  getComparableIncidents,
  hasUsableDiagnosisResult,
  validateComparisonSelection,
} from './comparison';
