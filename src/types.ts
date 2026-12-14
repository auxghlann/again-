export type DifficultyLevel = 'Easy' | 'Medium' | 'Hard';
export type QuizQuestionType = 'mcq' | 'tf' | 'fib';
export type QuizStatus = 'not_started' | 'in_progress' | 'completed';
export type SubmissionStatus = 'Accepted' | 'Wrong Answer' | 'Runtime Error' | 'Timeout' | 'Compile Error';

// Practice & Quiz Schemas
export interface PracticeTopicCard {
  id: string;
  title: string;
  topic?: string;
  tool?: string;
  icon?: string;
  sort_order?: number;
  total_questions?: number;
  answered_count?: number;
  done?: boolean;
  status?: QuizStatus;
}

export interface QuizQuestionItem {
  id: string;
  topic_id?: string;
  prompt: string;
  type: QuizQuestionType;
  options: string[] | null;
  correct?: number | boolean | null;
  answer?: string | null;
  explain?: string;
  order_index?: number;
}

export type QuizAnswerValue = string | number | boolean | { value: string | number | boolean; correct?: boolean };

export interface QuizProgressState {
  topicId: string;
  completedQuestions: number;
  totalQuestions: number;
  score: number;
  isCompleted: boolean;
  answers: Record<string, QuizAnswerValue>;
}

export interface QuizCardHeader {
  title: string;
  topic: string;
  tool: string;
  icon: string;
}

export interface QuizDetailResponse {
  card: QuizCardHeader;
  questions: QuizQuestionItem[];
  progress: QuizProgressState | null;
}

export interface QuizProgressUpsertRequest {
  questionIndex: number;
  selectedAnswer: string;
  isCorrect: boolean;
}

export interface QuizProgressActionResponse {
  status: string;
  topicId: string;
  completedQuestions: number;
  score: number;
  isCompleted: boolean;
}

// Study Plans & Coding Problems Schemas
export interface StudyPlanSummary {
  id: string;
  title: string;
  description: string;
  category?: string;
  difficulty?: DifficultyLevel;
  tags?: string[];
  subtitle?: string;
  language?: string;
  badge_text?: string;
  total_problems?: number;
  solved_count?: number;
}

export interface PlanProblemChecklistItem {
  id: string;
  title: string;
  difficulty: DifficultyLevel | string;
  order_index?: number;
  tags?: string[];
  language?: string;
  solved?: boolean;
}

export interface StudyPlanDetailResponse {
  id: string;
  title: string;
  subtitle?: string;
  description?: string;
  language: string;
  badge_text?: string;
  category?: string;
  problems: PlanProblemChecklistItem[];
  plan?: StudyPlanSummary;
}

// Analytical SQL & Tabular Types
export type SqlCellValue = string | number | boolean | null;
export type SqlRow = Record<string, SqlCellValue>;

export interface TableData {
  columns?: string[];
  rows?: (SqlRow | SqlCellValue[])[];
}

export interface TestCaseSqlInput {
  table_name?: string;
  columns?: string[];
  rows?: (SqlRow | SqlCellValue[])[];
  tables?: Record<string, TableData>;
}

export interface TestCaseSqlOutput {
  columns?: string[];
  rows?: SqlRow[];
}

export type TestCaseData =
  | TestCaseSqlInput
  | TestCaseSqlOutput
  | SqlCellValue
  | SqlCellValue[]
  | Record<string, SqlCellValue>;

export interface TestCaseItem {
  id?: string;
  problem_id?: string;
  case_index?: number;
  input?: TestCaseData;
  expected_output?: TestCaseData;
  is_hidden?: boolean;
  explanation?: string | null;
}

export interface CodingProblemDetailResponse {
  id: string;
  title: string;
  difficulty: DifficultyLevel | string;
  plan_id?: string | null;
  language: string;
  starter_code?: string;
  description_md?: string;
  setup_sql?: string | null;
  canonical_solution?: string | null;
  cases?: TestCaseItem[];
}

export interface SubmissionItem {
  id: string;
  problem_id?: string;
  language: string;
  status: SubmissionStatus | string;
  runtime_ms?: number;
  submitted_code?: string;
  created_at?: string;
}

// Execution Sandboxes Schemas
export type SqlDialect = 'postgresql' | 'mssql';

export interface SqlRunRequest {
  problem_id: string;
  user_sql: string;
  is_submission?: boolean;
  dialect?: SqlDialect;
  connection_string?: string | null;
}

export interface MssqlTestResponse {
  connected: boolean;
  server_version?: string | null;
  error?: string | null;
}

export interface SqlRunResponse {
  passed: boolean;
  status: SubmissionStatus | string;
  columns?: string[];
  rows?: SqlRow[];
  expected_rows?: SqlRow[];
  runtime_ms: number;
  diff?: string | null;
  error?: string | null;
}

export interface PythonRunRequest {
  problem_id: string;
  user_code: string;
  is_submission?: boolean;
}

export interface PythonRunResponse {
  passed: boolean;
  status: SubmissionStatus | string;
  passed_count: number;
  total_count: number;
  runtime_ms: number;
  output: string;
  error?: string | null;
}

// Real-World Projects & Multi-Step Pipeline Schemas
export interface ProjectSourceTable {
  name: string;
  description?: string | null;
  columns: string[];
  rows: SqlRow[];
}

export interface ProjectSummary {
  id: string;
  title: string;
  subtitle: string;
  domain: string;
  difficulty: DifficultyLevel | string;
  language: string;
  tags: string[];
  order_index: number;
  total_steps: number;
  solved: boolean;
  submission_count: number;
}

export interface ProjectStepExpectedOutput {
  columns: string[];
  rows: SqlRow[];
}

export interface ProjectStepItem {
  id: string;
  project_id: string;
  step_order: number;
  model_name: string;
  layer: 'staging' | 'intermediate' | 'dimension' | 'fact' | 'mart' | string;
  depends_on: string[];
  title: string;
  description_md: string;
  starter_code: string;
  validation_order_by?: string | null;
  expected_output: ProjectStepExpectedOutput;
}

export interface ProjectDetailResponse {
  id: string;
  title: string;
  subtitle: string;
  domain: string;
  difficulty: DifficultyLevel | string;
  language: string;
  tags: string[];
  overview_md: string;
  source_tables: ProjectSourceTable[];
  order_index: number;
  solved: boolean;
  steps: ProjectStepItem[];
}

export interface ProjectSubmissionItem {
  id: string;
  project_id: string;
  language: string;
  status: SubmissionStatus | string;
  passed_steps: number;
  total_steps: number;
  runtime_ms: number;
  submitted_steps: Record<string, string>;
  created_at: string;
}

export interface PipelineRunRequest {
  project_id: string;
  steps: Record<string, string>;
  up_to_step_order?: number | null;
  is_submission?: boolean;
  dialect?: SqlDialect;
  connection_string?: string | null;
}

export interface PipelineStepRunResult {
  step_id: string;
  step_order: number;
  model_name: string;
  layer: string;
  title: string;
  passed: boolean;
  status: string;
  runtime_ms: number;
  columns?: string[] | null;
  rows?: SqlRow[] | null;
  expected_rows?: SqlRow[] | null;
  diff?: string | null;
  error?: string | null;
}

export interface PipelineRunResponse {
  passed: boolean;
  status: string;
  passed_steps: number;
  total_steps: number;
  executed_steps: number;
  runtime_ms: number;
  dialect: string;
  steps: PipelineStepRunResult[];
  error?: string | null;
  submission_id?: string | null;
}

// System Health Diagnostics Schema
export interface HealthResponse {
  status: string;
  api?: string;
  db: string;
  runner?: string;
  runner_python?: string;
  version: string;
}

// Navigation Breadcrumbs
export interface BreadcrumbItem {
  label: string;
  href?: string;
}
export type BreadcrumbInput = string | BreadcrumbItem;

// API Error Payload Types
export interface FastApiValidationError {
  loc: (string | number)[];
  msg: string;
  type?: string;
}

export interface FastApiErrorPayload {
  detail?: string | FastApiValidationError[] | Record<string, string>;
}
