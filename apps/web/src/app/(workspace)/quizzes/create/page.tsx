import { Suspense } from 'react';
import { LucianQuizBuilder } from '@/components/lucian/LucianQuizBuilder';

export default function CreateQuizPage() {
  return (
    <Suspense fallback={<div className="ux quiz-studio"><div className="u042"><p>Đang tải trình tạo đề…</p></div></div>}>
      <LucianQuizBuilder />
    </Suspense>
  );
}
