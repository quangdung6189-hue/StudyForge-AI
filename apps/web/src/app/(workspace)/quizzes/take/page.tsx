import React, { Suspense } from 'react';
import { ExamRoomView } from '@/components/exam/ExamRoomView';

export default function TakeQuizPage() {
  return (
    <Suspense
      fallback={
        <div
          className="ux take-exam-canvas"
          style={{ display: 'grid', placeItems: 'center', minHeight: '60vh' }}
        >
          <div className="sf-skel" style={{ width: 'min(480px, 92vw)', height: 320, borderRadius: 24 }} />
        </div>
      }
    >
      <ExamRoomView mode="authenticated" />
    </Suspense>
  );
}
