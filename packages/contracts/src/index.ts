import { z } from 'zod';

export const IdSchema = z.string().uuid();
export const RoleSchema = z.enum(['student', 'teacher', 'admin']);
/** Types the document reader and the AI generator produce. */
export const QuestionTypeSchema = z.enum(['single', 'multiple', 'boolean', 'fill', 'short']);
/** Every type a stored/published question may have (ordering & matching are teacher-authored). */
export const AnyQuestionTypeSchema = z.enum(['single', 'multiple', 'boolean', 'fill', 'short', 'ordering', 'matching']);
export const MatchPairSchema = z.strictObject({ leftId: z.string().uuid(), rightId: z.string().uuid() });
export const AnswerOriginSchema = z.enum(['document', 'teacher', 'ai_suggested']);
export const DifficultySchema = z.enum(['recognition', 'comprehension', 'application']);
const EmailSchema = z.email().max(254).transform(v => v.toLowerCase());
const PasswordSchema = z.string().min(12).max(72).refine(v => Buffer.byteLength(v, 'utf8') <= 72, 'Password exceeds bcrypt byte limit');
export const RegisterSchema = z.strictObject({
  email: EmailSchema, password: PasswordSchema, name: z.string().trim().min(1).max(100),
  role: z.enum(['student', 'teacher']).default('student'),
  inviteCode: z.string().trim().max(64).optional(),
});
export const LoginSchema = z.strictObject({ email: EmailSchema, password: z.string().min(1).max(200) });
export const TokenSchema = z.strictObject({ token: z.string().regex(/^[a-f0-9]{64}$/) });
export const ForgotPasswordSchema = z.strictObject({ email: EmailSchema });
export const ResetPasswordSchema = TokenSchema.extend({ password: PasswordSchema });
export const ProfileUpdateSchema = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(),
  currentPassword: z.string().min(1).max(200).optional(),
  newPassword: PasswordSchema.optional(),
}).refine(v => v.name !== undefined || v.newPassword !== undefined, 'Cần cung cấp thông tin cần cập nhật');
export const UserSchema = z.strictObject({ id: IdSchema, email: EmailSchema, name: z.string(), role: RoleSchema });
export type UserDTO = z.infer<typeof UserSchema>;

export const PaginationSchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) });
export const DocumentStatusSchema = z.enum(['uploaded', 'extracting', 'ready', 'failed', 'needs_ocr']);
export const DocumentSchema = z.strictObject({
  id: IdSchema, title: z.string(), fileType: z.string(), size: z.number().int().nonnegative(),
  status: DocumentStatusSchema, createdAt: z.iso.datetime(),
});
export const DocumentPatchSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(), rawText: z.string().min(1).max(2_000_000).optional(),
  revision: z.number().int().nonnegative().optional(),
}).refine(v => v.title !== undefined || v.rawText !== undefined, 'No changes supplied');
export const DocumentChunkSchema = z.strictObject({ id: IdSchema, chunkIndex: z.number().int(), content: z.string(), pageNumber: z.number().int().nullable() });
export const DocumentDetailSchema = DocumentSchema.extend({ rawText: z.string().nullable(), chunks: z.array(DocumentChunkSchema), revision: z.number().int().nonnegative(), analysis: z.unknown().optional(), extraction: z.unknown().optional(), tools: z.object({ layoutReader: z.boolean() }).optional() });
export type DocumentDTO = z.infer<typeof DocumentSchema>;

export const SourceRefSchema = z.strictObject({ chunkId: IdSchema, quote: z.string().trim().min(1).max(2000) });
export const OptionSchema = z.strictObject({ id: IdSchema, text: z.string().trim().min(1).max(4000) });
export const BooleanStatementSchema = z.strictObject({
  id: IdSchema,
  letter: z.string().trim().min(1).max(4),
  text: z.string().trim().min(1).max(4000),
  trueOptionId: IdSchema,
  falseOptionId: IdSchema,
  correctOptionId: IdSchema,
});
export const StudentBooleanStatementSchema = BooleanStatementSchema.omit({ correctOptionId: true });
export const QuestionSchema = z.strictObject({
  id: IdSchema, type: AnyQuestionTypeSchema, stem: z.string().trim().min(1).max(8000),
  options: z.array(OptionSchema).max(12), correctOptionIds: z.array(IdSchema).max(12),
  acceptedAnswers: z.array(z.string().trim().min(1).max(4000)).max(20),
  explanation: z.string().trim().min(1).max(8000), points: z.number().positive().max(100),
  difficulty: DifficultySchema, topic: z.string().max(200), answerOrigin: AnswerOriginSchema,
  sourceRefs: z.array(SourceRefSchema).min(1).max(20), reviewed: z.boolean(),
  pairs: z.array(MatchPairSchema).max(6).optional(),
  audioAssetId: IdSchema.nullable().optional(),
  rubric: z.string().max(2000).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  booleanStatements: z.array(BooleanStatementSchema).min(2).max(8).optional(),
}).superRefine((q, ctx) => {
  const ids = new Set(q.options.map(o => o.id));
  const correct = new Set(q.correctOptionIds);
  if (ids.size !== q.options.length || correct.size !== q.correctOptionIds.length || q.correctOptionIds.some(id => !ids.has(id))) {
    ctx.addIssue({ code: 'custom', message: 'Options and answer keys must be unique and refer to the same question' });
  }
  if (q.type !== 'matching' && q.pairs?.length) ctx.addIssue({ code: 'custom', message: 'Only matching questions have pairs' });
  if (q.type === 'ordering') {
    // correctOptionIds lists every option once, in the correct order.
    if (q.options.length < 3 || q.options.length > 8 || correct.size !== q.options.length || q.acceptedAnswers.length) ctx.addIssue({ code: 'custom', message: 'Ordering questions need 3-8 items, all in the answer order' });
  } else if (q.type === 'matching') {
    const pairs = q.pairs ?? [];
    const used = pairs.flatMap(p => [p.leftId, p.rightId]);
    if (pairs.length < 2 || q.options.length !== pairs.length * 2 || new Set(used).size !== used.length || used.some(id => !ids.has(id)) || q.correctOptionIds.length || q.acceptedAnswers.length) {
      ctx.addIssue({ code: 'custom', message: 'Matching questions need 2-6 pairs covering every option once' });
    }
  } else if (q.type === 'fill' || q.type === 'short') {
    if (q.options.length || q.correctOptionIds.length || !q.acceptedAnswers.length) ctx.addIssue({ code: 'custom', message: 'Text questions require acceptedAnswers and no options' });
  } else if (q.type === 'boolean' && q.booleanStatements?.length) {
    const statementOptionIds = q.booleanStatements.flatMap(statement => [statement.trueOptionId, statement.falseOptionId]);
    const statementCorrectIds = q.booleanStatements.map(statement => statement.correctOptionId);
    if (q.options.length !== statementOptionIds.length || new Set(statementOptionIds).size !== statementOptionIds.length || statementOptionIds.some(id => !ids.has(id)) || statementCorrectIds.some((id, index) => id !== q.correctOptionIds[index] || ![q.booleanStatements![index].trueOptionId, q.booleanStatements![index].falseOptionId].includes(id))) {
      ctx.addIssue({ code: 'custom', message: 'Grouped true/false statements must each have one valid answer' });
    }
  } else if (q.options.length < 2 || !q.correctOptionIds.length || q.acceptedAnswers.length || ((q.type === 'single' || q.type === 'boolean') && correct.size !== 1) || (q.type === 'boolean' && q.options.length !== 2)) {
    ctx.addIssue({ code: 'custom', message: 'Invalid choice question answer key' });
  }
});
export const MAX_QUIZ_QUESTIONS = 500;
export const QuestionListSchema = z.array(QuestionSchema).min(1).max(MAX_QUIZ_QUESTIONS).superRefine((questions, ctx) => {
  const ids = new Set<string>();
  for (const q of questions) {
    for (const id of [q.id, ...q.options.map(o => o.id)]) {
      if (ids.has(id)) ctx.addIssue({ code: 'custom', message: 'Question/option IDs must be unique across the quiz' });
      ids.add(id);
    }
  }
});
export type FullQuestionDTO = z.infer<typeof QuestionSchema>;
export type QuestionDraftDTO = FullQuestionDTO;
export type QuestionType = z.infer<typeof QuestionTypeSchema>;
export type AnyQuestionType = z.infer<typeof AnyQuestionTypeSchema>;
export type MatchPair = z.infer<typeof MatchPairSchema>;

// Explicit allowlist: never derive this from a full question with object spread.
export const StudentAttemptQuestionSchema = z.strictObject({
  id: IdSchema, type: AnyQuestionTypeSchema, stem: z.string(), points: z.number(), options: z.array(OptionSchema),
  // matching: transient ids of the left column (original order); the rest are right-column choices
  matchLeft: z.array(IdSchema).optional(),
  audioUrl: z.string().max(200).optional(),
  booleanStatements: z.array(StudentBooleanStatementSchema).min(2).max(8).optional(),
});
export type StudentAttemptQuestionDTO = z.infer<typeof StudentAttemptQuestionSchema>;
const QuizGenerateBaseSchema = z.strictObject({
  documentId: IdSchema,
  questionCount: z.number().int().min(1).max(MAX_QUIZ_QUESTIONS),
  types: z.array(QuestionTypeSchema).min(1).max(5).refine(v => new Set(v).size === v.length),
  difficultyDistribution: z.strictObject({ recognition: z.number().min(0).max(100), comprehension: z.number().min(0).max(100), application: z.number().min(0).max(100) })
    .refine(v => Math.abs(v.recognition + v.comprehension + v.application - 100) < 0.001, 'Distribution must total 100').optional(),
});
export const QuizGenerateSchema = z.discriminatedUnion('mode', [
  // Accept old client payloads; analysis derives its count and levels from the source.
  QuizGenerateBaseSchema.extend({ mode: z.literal('ai_analyze'), questionCount: QuizGenerateBaseSchema.shape.questionCount.optional() }),
  QuizGenerateBaseSchema.extend({ mode: z.enum(['extract_existing', 'source_only']) }),
  QuizGenerateBaseSchema.extend({
    mode: z.literal('ai_generate'),
    matrix: z.array(z.strictObject({ type: QuestionTypeSchema, difficulty: DifficultySchema, count: z.number().int().min(0).max(MAX_QUIZ_QUESTIONS) })).max(15).optional(),
  }),
]).superRefine((v, ctx) => {
  if (v.mode !== 'ai_generate' || !v.matrix) return;
  const total = v.matrix.reduce((sum, cell) => sum + cell.count, 0);
  if (total !== v.questionCount || v.matrix.some(cell => cell.count > 0 && !v.types.includes(cell.type))) ctx.addIssue({ code: 'custom', message: 'Matrix must use the selected types and total questionCount' });
});
export const QuizSettingsConfigSchema = z.strictObject({
  shuffleQuestions: z.boolean().default(true),
  shuffleOptions: z.boolean().default(true),
  examSecurity: z.boolean().default(false),
  antiCheatMaxViolations: z.number().int().min(0).max(20).default(0),
  passingScore: z.number().int().min(10).max(100).default(50),
  showInstantExplanation: z.boolean().default(true),
});
export type QuizSettingsConfig = z.infer<typeof QuizSettingsConfigSchema>;
export const QuizSettingsPatchSchema = z.strictObject({
  shuffleQuestions: z.boolean().optional(),
  shuffleOptions: z.boolean().optional(),
  examSecurity: z.boolean().optional(),
  antiCheatMaxViolations: z.number().int().min(0).max(20).optional(),
  passingScore: z.number().int().min(10).max(100).optional(),
  showInstantExplanation: z.boolean().optional(),
});
export type QuizSettingsPatch = z.infer<typeof QuizSettingsPatchSchema>;
export const QuizCreateSchema = z.strictObject({
  documentId: IdSchema, title: z.string().trim().min(1).max(200), description: z.string().max(4000).default(''), questions: QuestionListSchema,
});
export const QuizPatchSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(4000).optional(),
  questions: QuestionListSchema.optional(),
  quizSettings: QuizSettingsPatchSchema.optional(),
  passingScore: z.number().int().min(10).max(100).optional(),
}).refine(v => Object.keys(v).length > 0);
export const QuizPublishSchema = z.strictObject({
  durationMinutes: z.number().int().min(1).max(1440).optional(), deadline: z.iso.datetime().optional(), allowReview: z.boolean(),
});
export const QuizSnapshotSchema = z.strictObject({
  title: z.string(), description: z.string(), durationMinutes: z.number().int().positive(),
  deadline: z.iso.datetime().nullable(), allowReview: z.boolean(), questions: QuestionListSchema,
});
export type QuizSnapshot = z.infer<typeof QuizSnapshotSchema>;
export const QuizSummarySchema = z.strictObject({
  id: IdSchema,
  title: z.string(),
  description: z.string().optional(),
  cleanDescription: z.string().optional(),
  quizSettings: QuizSettingsConfigSchema.optional(),
  passingScore: z.number().int().min(10).max(100).optional(),
  isPracticeMode: z.boolean().optional(),
  isPublished: z.boolean(),
  durationMinutes: z.number(),
  allowReview: z.boolean().optional(),
  opensAt: z.string().nullable().optional(),
  deadline: z.string().nullable().optional(),
  maxAttempts: z.number().int().nullable().optional(),
  shareCode: z.string().nullable().optional(),
  createdAt: z.iso.datetime(),
});
export const QuizDetailSchema = QuizSummarySchema.extend({ description: z.string(), shareCode: z.string().nullable(), questions: QuestionListSchema });

export const AttemptStartSchema = z.strictObject({ quizId: IdSchema.optional(), shareCode: z.string().trim().min(4).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(), retry: z.boolean().optional() })
  .refine(v => Boolean(v.quizId || v.shareCode), 'Provide quizId or shareCode');
export const PublicAttemptStartSchema = z.strictObject({
  shareCode: z.string().trim().min(4).max(64).regex(/^[A-Za-z0-9_-]+$/),
  guestName: z.string().trim().max(80).optional(),
  retry: z.boolean().optional(),
});
export const PublicAttemptCheckSchema = z.strictObject({
  questionId: IdSchema,
  values: z.array(z.string().max(4000)).min(1).max(20),
});
export const AnswerMapSchema = z.record(IdSchema, z.array(z.string().max(4000)).max(20)).refine(v => Object.keys(v).length <= MAX_QUIZ_QUESTIONS, 'Too many answers');
export const SaveAnswersSchema = z.strictObject({ answers: AnswerMapSchema });
export const AttemptSubmitBodySchema = z.strictObject({
  answers: AnswerMapSchema.optional(),
  violations: z.number().int().min(0).max(1000).optional(),
});
export type AnswerMap = z.infer<typeof AnswerMapSchema>;
export const PracticeFeedbackSchema = z.strictObject({
  questionId: IdSchema,
  correct: z.boolean(),
  credit: z.number(),
  earnedPoints: z.number(),
  points: z.number(),
  correctOptionIds: z.array(IdSchema),
  acceptedAnswers: z.array(z.string()),
  pairs: z.array(MatchPairSchema).optional(),
  booleanStatements: z.array(BooleanStatementSchema).optional(),
  explanation: z.string(),
  sourceRefs: z.array(z.strictObject({ quote: z.string() })),
});
export type PracticeFeedbackDTO = z.infer<typeof PracticeFeedbackSchema>;
export const GradedQuestionSchema = z.strictObject({
  questionId: IdSchema,
  displayIndex: z.number().int().min(1).optional(),
  stem: z.string().optional(),
  options: z.array(OptionSchema).optional(),
  studentAnswer: z.array(z.string()).optional(),
  earnedPoints: z.number(),
  points: z.number(),
  correct: z.boolean(),
  isCorrect: z.boolean().optional(),
  correctOptionIds: z.array(IdSchema).optional(),
  acceptedAnswers: z.array(z.string()).optional(),
  explanation: z.string().optional(),
  sourceRefs: z.array(SourceRefSchema).optional(),
  type: AnyQuestionTypeSchema.optional(),
  difficulty: DifficultySchema.optional(),
  pairs: z.array(MatchPairSchema).optional(),
  booleanStatements: z.array(BooleanStatementSchema).optional(),
  // text answer that did not match exactly and has no teacher decision yet
  pendingReview: z.boolean().optional(),
  feedback: z.string().optional(),
});
export const AttemptGradedResultSchema = z.strictObject({ questions: z.array(GradedQuestionSchema), byTopic: z.record(z.string(), z.object({ earnedPoints: z.number(), totalPoints: z.number() })) });
export type AttemptGradedResultDTO = z.infer<typeof AttemptGradedResultSchema>;
export const AttemptStartResponseSchema = z.strictObject({
  attemptId: IdSchema,
  quizId: IdSchema,
  quizTitle: z.string(),
  durationMinutes: z.number(),
  startedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  serverNow: z.iso.datetime(),
  questions: z.array(StudentAttemptQuestionSchema),
  answers: AnswerMapSchema,
  checked: z.record(IdSchema, PracticeFeedbackSchema),
  isSubmitted: z.boolean(),
  isPracticeMode: z.boolean(),
  maxAttempts: z.number().int().nullable(),
  attemptsUsed: z.number().int().nonnegative(),
  score: z.number().optional(),
  totalPoints: z.number().optional(),
  passed: z.boolean().optional(),
  details: AttemptGradedResultSchema.optional(),
  quizSettings: QuizSettingsConfigSchema.optional(),
  cleanDescription: z.string().optional(),
  passingScore: z.number().int().min(10).max(100).optional(),
  allowReview: z.boolean().optional(),
  guestName: z.string().nullable().optional(),
  violations: z.number().int().nonnegative().optional(),
});
export type AttemptStartResponse = z.infer<typeof AttemptStartResponseSchema>;
export const ReviewRatingSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type ReviewRating = z.infer<typeof ReviewRatingSchema>;
export const AttemptSubmitResponseSchema = z.strictObject({
  attemptId: IdSchema,
  recordId: IdSchema.optional(),
  submittedAt: z.iso.datetime(),
  score: z.number(),
  totalPoints: z.number(),
  passed: z.boolean(),
  passingScore: z.number().int().min(10).max(100).optional(),
  isPracticeMode: z.boolean().optional(),
  allowReview: z.boolean().optional(),
  violations: z.number().int().nonnegative().optional(),
  guestName: z.string().nullable().optional(),
  details: AttemptGradedResultSchema.optional(),
});
export type AttemptSubmitResponse = z.infer<typeof AttemptSubmitResponseSchema>;
export const ApiErrorSchema = z.strictObject({ error: z.strictObject({ code: z.string(), message: z.string() }) });
