'use client';

import React from 'react';
import type { AttemptGradedResultDTO } from '@studyforge/contracts';
import { MathText } from '@/components/common/MathText';
import './exam-result-review.css';

type GradedQuestion = AttemptGradedResultDTO['questions'][number];

interface ExamResultReviewProps {
  questions?: GradedQuestion[];
  allowReview: boolean;
  title?: string;
}

export function ExamResultReview({
  questions = [],
  allowReview,
  title = 'Chi tiết bài làm & Căn cứ trích dẫn nguồn',
}: ExamResultReviewProps) {
  if (!allowReview || questions.length === 0) {
    if (!allowReview) {
      return (
        <div className="res-review-locked" role="status">
          Giáo viên chưa bật chế độ xem lại đáp án chi tiết cho bài thi này.
        </div>
      );
    }
    return null;
  }

  return (
    <div>
      <div className="res-review-title">
        <h3>{title}</h3>
      </div>
      {questions.map((q, idx) => {
        const number = q.displayIndex ?? idx + 1;
        const tone = q.pendingReview ? 'var(--ux-warn)' : q.correct ? 'var(--ux-mint)' : 'var(--ux-danger)';
        const statusLabel = q.pendingReview ? 'Chờ chấm' : q.correct ? 'Đúng' : 'Chưa đúng';
        const optionMap = new Map((q.options ?? []).map((o) => [o.id, o.text]));
        const picked = q.studentAnswer ?? [];
        const correctSet = new Set(q.correctOptionIds ?? []);
        const pickedSet = new Set(picked);
        const isChoice = Boolean(q.options?.length && q.type !== 'ordering' && q.type !== 'matching');

        return (
          <article
            key={q.questionId || idx}
            className="res-review-item"
            style={{ '--item-tone': tone } as React.CSSProperties}
          >
            <div className="res-review-head">
              <span className="res-review-badge">
                <i aria-hidden="true">
                  {q.correct ? (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  )}
                </i>
                Câu {number}: {statusLabel}
              </span>
              <span className="res-review-pts">
                +{q.earnedPoints}/{q.points} điểm
              </span>
            </div>

            {q.stem && (
              <div className="res-review-stem">
                <MathText text={q.stem} />
              </div>
            )}

            {q.type === 'boolean' && q.booleanStatements?.length ? (
              <div className="res-review-options">
                {q.booleanStatements.map(statement => {
                  const pickedId = picked.find(id => id === statement.trueOptionId || id === statement.falseOptionId);
                  const pickedText = pickedId === statement.trueOptionId ? 'Đúng' : pickedId === statement.falseOptionId ? 'Sai' : 'Chưa trả lời';
                  const correctText = statement.correctOptionId === statement.trueOptionId ? 'Đúng' : 'Sai';
                  return <div key={statement.id} className="res-review-opt"><span className="res-review-opt-main"><b>{statement.letter})</b><MathText text={statement.text} inline /></span><span className="res-review-opt-tags"><span className="res-review-tag pick">Bạn chọn: {pickedText}</span><span className="res-review-tag good">Đáp án: {correctText}</span></span></div>;
                })}
              </div>
            ) : isChoice && q.options && (
              <div className="res-review-options">
                {q.options.map((opt, oIdx) => {
                  const isPicked = pickedSet.has(opt.id);
                  const isRight = correctSet.has(opt.id);
                  return (
                    <div
                      key={opt.id}
                      className="res-review-opt"
                      data-picked={isPicked || undefined}
                      data-correct={isRight || undefined}
                    >
                      <span className="res-review-opt-main">
                        {q.type !== 'boolean' && <b>{String.fromCharCode(65 + oIdx)}.</b>}
                        <MathText text={opt.text} inline />
                      </span>
                      {(isPicked || isRight) && (
                        <span className="res-review-opt-tags">
                          {isPicked && <span className="res-review-tag pick">Bạn chọn</span>}
                          {isRight && <span className="res-review-tag good">Đáp án đúng</span>}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {q.type === 'ordering' && (
              <div className="res-review-answer-row">
                <div>
                  <b>Thứ tự bạn chọn:</b>{' '}
                  {picked.length
                    ? picked.map((id) => optionMap.get(id) ?? id).join(' → ')
                    : '(Chưa trả lời)'}
                </div>
                {q.correctOptionIds && q.correctOptionIds.length > 0 && (
                  <div style={{ marginTop: 4, color: 'var(--ux-mint)' }}>
                    <b>Thứ tự đúng:</b> {q.correctOptionIds.map((id) => optionMap.get(id) ?? id).join(' → ')}
                  </div>
                )}
              </div>
            )}

            {q.type === 'matching' && (
              <div className="res-review-answer-row">
                <div>
                  <b>Ghép đôi của bạn:</b>{' '}
                  {picked.length
                    ? picked
                        .map((pair) => {
                          const [l, r] = pair.split(':');
                          return `${optionMap.get(l) ?? l} → ${optionMap.get(r) ?? r}`;
                        })
                        .join('; ')
                    : '(Chưa trả lời)'}
                </div>
                {q.pairs && q.pairs.length > 0 && (
                  <div style={{ marginTop: 4, color: 'var(--ux-mint)' }}>
                    <b>Đáp án đúng:</b>{' '}
                    {q.pairs.map((p) => `${optionMap.get(p.leftId) ?? p.leftId} → ${optionMap.get(p.rightId) ?? p.rightId}`).join('; ')}
                  </div>
                )}
              </div>
            )}

            {(!q.options?.length || q.type === 'short' || q.type === 'fill') && (
              <div className="res-review-answer-row">
                <div>
                  <b>Bài làm của bạn:</b> {picked.length && picked.some(Boolean) ? picked.join(' / ') : '(Bỏ trống)'}
                </div>
                {q.acceptedAnswers && q.acceptedAnswers.length > 0 && (
                  <div style={{ marginTop: 4, color: 'var(--ux-mint)' }}>
                    <b>Đáp án chấp nhận:</b> <MathText text={q.acceptedAnswers.join(' / ')} inline />
                  </div>
                )}
              </div>
            )}

            {q.pendingReview && <div className="res-pending">Chờ giáo viên xem xét cách diễn đạt của bạn.</div>}
            {q.feedback && (
              <div className="res-pending" data-tone="teacher">
                <b>Nhận xét của giáo viên:</b> {q.feedback}
              </div>
            )}

            {q.explanation && (
              <div className="res-review-exp">
                <b>Giải thích chi tiết:</b> <MathText text={q.explanation} inline />
              </div>
            )}

            {q.sourceRefs && q.sourceRefs.length > 0 && (
              <div className="citation-tag">
                <b style={{ color: 'var(--ux-accent-text)' }}>Trích dẫn tài liệu:</b> “
                <MathText text={q.sourceRefs[0].quote} inline />”
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
