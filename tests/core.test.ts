import { describe, it, expect } from 'vitest';
import {
  attemptDeadline,
  isExpired,
  seededShuffle,
  transientId,
  studentQuestions,
  decodeAnswers,
  grade,
  applyOverrides,
  assertCitations,
  chunkText,
} from '@studyforge/core';
import type { FullQuestionDTO, QuizSnapshot } from '@studyforge/contracts';

describe('StudyForge Core Logic', () => {
  it('enforces deadline as earlier of duration or quiz deadline', () => {
    const start = new Date('2026-10-21T10:00:00Z');
    const quizDeadline = new Date('2026-10-21T10:20:00Z');

    // 30 min duration but quiz closes in 20 min -> deadline must be 10:20
    const d1 = attemptDeadline(start, 30, quizDeadline);
    expect(d1.toISOString()).toBe('2026-10-21T10:20:00.000Z');

    // 15 min duration with quiz closing in 20 min -> deadline must be 10:15
    const d2 = attemptDeadline(start, 15, quizDeadline);
    expect(d2.toISOString()).toBe('2026-10-21T10:15:00.000Z');
  });

  it('performs deterministic seeded shuffle', () => {
    const list = [1, 2, 3, 4, 5, 6, 7, 8];
    const s1 = seededShuffle(list, 'fixed-seed');
    const s2 = seededShuffle(list, 'fixed-seed');
    const s3 = seededShuffle(list, 'different-seed');

    expect(s1).toEqual(s2);
    expect(s1).not.toEqual(s3);
    expect(s1.sort()).toEqual(list);
  });

  it('generates student questions without leaking answers or explanations', () => {
    const sampleQuestion: FullQuestionDTO = {
      id: 'a0000000-0000-0000-0000-000000000001',
      type: 'single',
      stem: 'Thủ đô của Việt Nam là gì?',
      options: [
        { id: 'b0000000-0000-0000-0000-000000000001', text: 'Hà Nội' },
        { id: 'b0000000-0000-0000-0000-000000000002', text: 'TP. Hồ Chí Minh' },
      ],
      correctOptionIds: ['b0000000-0000-0000-0000-000000000001'],
      acceptedAnswers: [],
      explanation: 'Hà Nội là thủ đô của nước CHXHCN Việt Nam.',
      points: 10,
      difficulty: 'recognition',
      topic: 'Địa lí',
      answerOrigin: 'document',
      sourceRefs: [{ chunkId: 'c0000000-0000-0000-0000-000000000001', quote: 'Hà Nội là thủ đô' }],
      reviewed: true,
    };

    const snapshot: QuizSnapshot = {
      title: 'Đề kiểm tra Địa lí',
      description: 'Đề mẫu',
      durationMinutes: 15,
      deadline: null,
      allowReview: true,
      questions: [sampleQuestion],
    };

    const seed = 'exam-seed-123';
    const studentQs = studentQuestions(snapshot, seed);

    expect(studentQs).toHaveLength(1);
    const sq = studentQs[0];
    expect(sq.stem).toBe('Thủ đô của Việt Nam là gì?');
    // Ensure real IDs are masked into transient opaque UUIDs
    expect(sq.id).not.toBe(sampleQuestion.id);
    expect(sq.options[0].id).not.toBe(sampleQuestion.options[0].id);

    // CRITICAL: Ensure NO answer keys or explanations in student object
    expect((sq as any).correctOptionIds).toBeUndefined();
    expect((sq as any).explanation).toBeUndefined();
    expect((sq as any).answerOrigin).toBeUndefined();

    // Decode answers back to real IDs
    const studentSelectedOptionTransientId = sq.options.find(o => o.text === 'Hà Nội')!.id;
    const decoded = decodeAnswers(snapshot, seed, {
      [sq.id]: [studentSelectedOptionTransientId],
    });

    expect(decoded[sampleQuestion.id]).toEqual(['b0000000-0000-0000-0000-000000000001']);

    // Grade
    const result = grade(snapshot.questions, decoded);
    expect(result.score).toBe(10);
    expect(result.passed).toBe(true);
  });

  it('keeps grouped true/false statements as one question and grants per-statement credit', () => {
    const question: FullQuestionDTO = {
      id: 'a0000000-0000-0000-0000-000000000010', type: 'boolean', stem: 'Xét các nhận định:', points: 4,
      options: [
        { id: 'b0000000-0000-0000-0000-000000000011', text: 'Đúng' }, { id: 'b0000000-0000-0000-0000-000000000012', text: 'Sai' },
        { id: 'b0000000-0000-0000-0000-000000000013', text: 'Đúng' }, { id: 'b0000000-0000-0000-0000-000000000014', text: 'Sai' },
      ],
      correctOptionIds: ['b0000000-0000-0000-0000-000000000011', 'b0000000-0000-0000-0000-000000000014'], acceptedAnswers: [], explanation: 'Theo nguồn.', difficulty: 'comprehension', topic: 'Kiểm tra', answerOrigin: 'document', reviewed: true,
      sourceRefs: [{ chunkId: 'c0000000-0000-0000-0000-000000000001', quote: 'Nguồn' }],
      booleanStatements: [
        { id: 'd0000000-0000-0000-0000-000000000011', letter: 'a', text: 'Mệnh đề A', trueOptionId: 'b0000000-0000-0000-0000-000000000011', falseOptionId: 'b0000000-0000-0000-0000-000000000012', correctOptionId: 'b0000000-0000-0000-0000-000000000011' },
        { id: 'd0000000-0000-0000-0000-000000000012', letter: 'b', text: 'Mệnh đề B', trueOptionId: 'b0000000-0000-0000-0000-000000000013', falseOptionId: 'b0000000-0000-0000-0000-000000000014', correctOptionId: 'b0000000-0000-0000-0000-000000000014' },
      ],
    };
    const snapshot: QuizSnapshot = { title: 'Đúng sai', description: '', durationMinutes: 10, deadline: null, allowReview: true, questions: [question] };
    const student = studentQuestions(snapshot, 'group-seed')[0];
    expect(student.booleanStatements).toHaveLength(2);
    expect((student.booleanStatements?.[0] as any).correctOptionId).toBeUndefined();
    const firstCorrect = student.booleanStatements![0].trueOptionId;
    const secondWrong = student.booleanStatements![1].trueOptionId;
    const decoded = decodeAnswers(snapshot, 'group-seed', { [student.id]: [firstCorrect, secondWrong] });
    expect(grade([question], decoded).score).toBe(2);
  });

  it('validates citations against document chunks', () => {
    const chunk = { id: 'c0000000-0000-0000-0000-000000000001', content: 'Quang hợp diễn ra tại lục lạp của tế bào thực vật.' };
    const validQuestion: FullQuestionDTO = {
      id: 'a0000000-0000-0000-0000-000000000002',
      type: 'single',
      stem: 'Nơi diễn ra quang hợp?',
      options: [
        { id: 'b0000000-0000-0000-0000-000000000003', text: 'Lục lạp' },
        { id: 'b0000000-0000-0000-0000-000000000004', text: 'Không bào' },
      ],
      correctOptionIds: ['b0000000-0000-0000-0000-000000000003'],
      acceptedAnswers: [],
      explanation: 'Theo tài liệu Sinh học',
      points: 5,
      difficulty: 'recognition',
      topic: 'Sinh học',
      answerOrigin: 'document',
      sourceRefs: [{ chunkId: chunk.id, quote: 'Quang hợp diễn ra tại lục lạp' }],
      reviewed: true,
    };

    expect(() => assertCitations([validQuestion], [chunk])).not.toThrow();

    const invalidQuestion = {
      ...validQuestion,
      sourceRefs: [{ chunkId: chunk.id, quote: 'Cụm từ này hoàn toàn không có trong sách' }],
    };
    expect(() => assertCitations([invalidQuestion], [chunk])).toThrow('Citation does not match document text');
  });

  it('chunks Vietnamese text correctly', () => {
    const sampleText = 'Đoạn một về tự nhiên Việt Nam.\fĐoạn hai về khí hậu nhiệt đới gió mùa.';
    const chunks = chunkText(sampleText, 50, 10);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0].content).toContain('Đoạn một');
  });

  it('respects shuffleQuestions=false and shuffleOptions=false while keeping ordering/matching safe', () => {
    const baseRef = [{ chunkId: 'c0000000-0000-0000-0000-000000000001', quote: 'Nguồn chuẩn' }];
    const q1: FullQuestionDTO = {
      id: 'q1',
      type: 'single',
      stem: 'Câu 1',
      options: [
        { id: 'q1-a', text: 'A1' },
        { id: 'q1-b', text: 'B1' },
        { id: 'q1-c', text: 'C1' },
        { id: 'q1-d', text: 'D1' },
      ],
      correctOptionIds: ['q1-a'],
      acceptedAnswers: [],
      explanation: 'Giải thích 1',
      points: 2,
      difficulty: 'recognition',
      topic: 'Chung',
      answerOrigin: 'document',
      sourceRefs: baseRef,
      reviewed: true,
    };
    const q2: FullQuestionDTO = {
      id: 'q2',
      type: 'multiple',
      stem: 'Câu 2',
      options: [
        { id: 'q2-a', text: 'M1' },
        { id: 'q2-b', text: 'M2' },
        { id: 'q2-c', text: 'M3' },
        { id: 'q2-d', text: 'M4' },
      ],
      correctOptionIds: ['q2-a', 'q2-b'],
      acceptedAnswers: [],
      explanation: 'Giải thích 2',
      points: 2,
      difficulty: 'comprehension',
      topic: 'Chung',
      answerOrigin: 'document',
      sourceRefs: baseRef,
      reviewed: true,
    };
    const q3: FullQuestionDTO = {
      id: 'q3',
      type: 'ordering',
      stem: 'Câu 3 sắp xếp',
      options: [
        { id: 'o-1', text: 'Bước 1' },
        { id: 'o-2', text: 'Bước 2' },
        { id: 'o-3', text: 'Bước 3' },
      ],
      correctOptionIds: ['o-1', 'o-2', 'o-3'],
      acceptedAnswers: [],
      explanation: 'Giải thích 3',
      points: 2,
      difficulty: 'application',
      topic: 'Chung',
      answerOrigin: 'teacher',
      sourceRefs: baseRef,
      reviewed: true,
    };
    const q4: FullQuestionDTO = {
      id: 'q4',
      type: 'matching',
      stem: 'Câu 4 ghép cặp',
      options: [
        { id: 'l-1', text: 'Việt Nam' },
        { id: 'r-1', text: 'Hà Nội' },
        { id: 'l-2', text: 'Nhật Bản' },
        { id: 'r-2', text: 'Tokyo' },
      ],
      correctOptionIds: [],
      pairs: [
        { leftId: 'l-1', rightId: 'r-1' },
        { leftId: 'l-2', rightId: 'r-2' },
      ],
      acceptedAnswers: [],
      explanation: 'Giải thích 4',
      points: 4,
      difficulty: 'comprehension',
      topic: 'Chung',
      answerOrigin: 'teacher',
      sourceRefs: baseRef,
      reviewed: true,
    };

    const snapshot: QuizSnapshot = {
      title: 'Đề thứ tự cố định',
      description: '',
      durationMinutes: 20,
      deadline: null,
      allowReview: true,
      questions: [q1, q2, q3, q4],
    };

    const seed = 'unshuffled-test-seed';
    const sq = studentQuestions(snapshot, seed, {
      shuffleQuestions: false,
      shuffleOptions: false,
    });

    expect(sq.map(q => q.stem)).toEqual(['Câu 1', 'Câu 2', 'Câu 3 sắp xếp', 'Câu 4 ghép cặp']);
    expect(sq[0].options.map(o => o.text)).toEqual(['A1', 'B1', 'C1', 'D1']);
    expect(sq[1].options.map(o => o.text)).toEqual(['M1', 'M2', 'M3', 'M4']);
    // Ordering and matching right-column must still shuffle away so keys never leak
    expect(sq[2].options.map(o => o.text)).not.toEqual(['Bước 1', 'Bước 2', 'Bước 3']);
    expect(sq[3].options.slice(2).map(o => o.text)).not.toEqual(['Hà Nội', 'Tokyo']);
    // IDs remain masked
    expect(sq[0].id).not.toBe('q1');
    expect(sq[0].options[0].id).not.toBe('q1-a');

    const decoded = decodeAnswers(snapshot, seed, {
      [sq[0].id]: [sq[0].options[0].id],
    });
    expect(decoded.q1).toEqual(['q1-a']);
  });

  it('applies custom passingScore threshold in grade and applyOverrides', () => {
    const baseRef = [{ chunkId: 'c1', quote: 'Trích dẫn' }];
    const questions: FullQuestionDTO[] = [
      {
        id: 'q1',
        type: 'single',
        stem: 'Câu 1',
        options: [{ id: 'a1', text: 'Đúng' }, { id: 'b1', text: 'Sai' }],
        correctOptionIds: ['a1'],
        acceptedAnswers: [],
        explanation: 'E1',
        points: 7,
        difficulty: 'recognition',
        topic: 'T',
        answerOrigin: 'teacher',
        sourceRefs: baseRef,
        reviewed: true,
      },
      {
        id: 'q2',
        type: 'short',
        stem: 'Câu 2',
        options: [],
        correctOptionIds: [],
        acceptedAnswers: ['Oxy'],
        explanation: 'E2',
        points: 3,
        difficulty: 'recognition',
        topic: 'T',
        answerOrigin: 'teacher',
        sourceRefs: baseRef,
        reviewed: true,
      },
    ];

    const resAt80 = grade(questions, { q1: ['a1'], q2: ['Sai'] }, 80);
    expect(resAt80.score).toBe(7);
    expect(resAt80.totalPoints).toBe(10);
    expect(resAt80.passed).toBe(false);

    const resAt70 = grade(questions, { q1: ['a1'], q2: ['Sai'] }, 70);
    expect(resAt70.passed).toBe(true);

    const overridden = applyOverrides(
      resAt80.details,
      [{ questionId: 'q2', points: 1, feedback: 'Đạt ý phụ' }],
      80,
    );
    expect(overridden.score).toBe(8);
    expect(overridden.passed).toBe(true);
  });
});
