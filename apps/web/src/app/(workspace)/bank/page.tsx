'use client';

import { useRouter } from 'next/navigation';
import { MAX_QUIZ_QUESTIONS } from '@studyforge/contracts';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ReducedMotionConfig, spring, transition, useShouldReduceMotion, useTempoTransition } from '@animate-ui/react/utils/motion';
import { MathText } from '@/components/common/MathText';
import { useFeedback } from '@/components/ui/Feedback';
import { Modal } from '@/components/ui/Modal';
import { DIFFICULTY_LABELS, ORIGIN_LABELS, TYPE_LABELS } from '@/lib/labels';
import '../pages.css';
import './bank.css';

type Q = {
  id: string; type: string; stem: string; difficulty: string; topic: string; tags: string[]; answerOrigin: string; reviewed: boolean; points: number;
  answer: string; options: string[]; documentId: string; documentTitle: string; quizId: string | null; quizTitle: string; isPublished: boolean;
};

const PAGE_LIMIT = 50;

export default function BankPage() {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const reduce = useShouldReduceMotion();
  const dockIn = useTempoTransition(spring.toast);
  const dockOut = useTempoTransition(transition.dismiss);

  const [items, setItems] = useState<Q[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('all');
  const [level, setLevel] = useState('all');
  const [doc, setDoc] = useState('all');
  const [tag, setTag] = useState('all');
  const [knownDocs, setKnownDocs] = useState<Map<string, string>>(() => new Map());
  const [knownTags, setKnownTags] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedCache, setSelectedCache] = useState<Record<string, Q>>({});
  const [tagDraft, setTagDraft] = useState<Record<string, string>>({});
  const [composer, setComposer] = useState<{ title: string; minutes: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Q | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const composeTitleRef = useRef<HTMLInputElement>(null);

  const deferredSearch = useDeferredValue(search);
  const trimmedSearch = deferredSearch.trim();

  const loadPage = useCallback(async (targetPage: number, signal?: AbortSignal, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(targetPage), limit: String(PAGE_LIMIT) });
      if (type !== 'all') qs.set('type', type);
      if (level !== 'all') qs.set('difficulty', level);
      if (doc !== 'all') qs.set('documentId', doc);
      if (tag !== 'all') qs.set('tag', tag);
      if (trimmedSearch) qs.set('search', trimmedSearch);

      const res = await fetch(`/api/bank?${qs.toString()}`, { signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Chưa tải được kho câu hỏi.');

      const rows: Q[] = data.items ?? [];
      setItems(rows);
      setTotal(typeof data.total === 'number' ? data.total : rows.length);
      setKnownDocs((prev) => {
        const next = new Map(prev);
        for (const r of rows) {
          if (r.documentId && r.documentTitle) next.set(r.documentId, r.documentTitle);
        }
        return next;
      });
      setKnownTags((prev) => [...new Set([...prev, ...rows.flatMap((r) => r.tags)])].sort());
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        toast((err as Error).message || 'Chưa tải được kho câu hỏi.', 'danger');
      }
    } finally {
      setLoading(false);
    }
  }, [type, level, doc, tag, trimmedSearch, toast]);

  useEffect(() => {
    const controller = new AbortController();
    void loadPage(page, controller.signal);
    return () => controller.abort();
  }, [page, loadPage]);

  const documents = useMemo(() => [...knownDocs.entries()], [knownDocs]);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));

  const q = deferredSearch.toLocaleLowerCase('vi').trim();
  const visible = items.filter((i) =>
    (type === 'all' || i.type === type) &&
    (level === 'all' || i.difficulty === level) &&
    (doc === 'all' || i.documentId === doc) &&
    (tag === 'all' || i.tags.includes(tag)) &&
    (!q || i.stem.toLocaleLowerCase('vi').includes(q) || i.topic.toLocaleLowerCase('vi').includes(q) || i.tags.some((t) => t.toLocaleLowerCase('vi').includes(q))),
  );

  const chosen = selected.map((id) => selectedCache[id] ?? items.find((i) => i.id === id)).filter((x): x is Q => Boolean(x));
  const mixedDocs = new Set(chosen.map((i) => i.documentId)).size > 1;

  const toggle = (item: Q) => {
    setSelected((s) => (s.includes(item.id) ? s.filter((x) => x !== item.id) : [...s, item.id].slice(0, MAX_QUIZ_QUESTIONS)));
    setSelectedCache((prev) => ({ ...prev, [item.id]: item }));
  };

  const selectAllVisible = () => {
    setSelected((s) => [...new Set([...s, ...visible.map((i) => i.id)])].slice(0, MAX_QUIZ_QUESTIONS));
    setSelectedCache((prev) => {
      const next = { ...prev };
      for (const item of visible) next[item.id] = item;
      return next;
    });
  };

  const saveTags = async (item: Q, next: string[]) => {
    try {
      const res = await fetch(`/api/bank/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Chưa lưu được thẻ.');
      const nextTags = data.tags ?? next;
      setItems((list) => list.map((x) => (x.id === item.id ? { ...x, tags: nextTags } : x)));
      setKnownTags((prev) => [...new Set([...prev, ...nextTags])].sort());
    } catch (err) {
      toast((err as Error).message, 'danger');
    }
  };

  const addTag = (item: Q) => {
    const value = (tagDraft[item.id] ?? '').trim();
    if (!value) return;
    setTagDraft((d) => ({ ...d, [item.id]: '' }));
    if (!item.tags.includes(value)) void saveTags(item, [...item.tags, value]);
  };

  const saveEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing || editBusy) return;
    setEditBusy(true);
    try {
      const bodyPayload: Record<string, unknown> = {
        difficulty: editing.difficulty,
        topic: editing.topic.trim(),
      };
      if (!editing.isPublished) {
        bodyPayload.stem = editing.stem.trim();
        bodyPayload.points = Math.max(0.25, Math.min(100, Number(editing.points) || 1));
      }
      const res = await fetch(`/api/bank/${editing.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Chưa cập nhật được câu hỏi.');
      setItems((list) =>
        list.map((x) =>
          x.id === editing.id
            ? {
                ...x,
                difficulty: editing.difficulty,
                topic: editing.topic.trim(),
                ...(!editing.isPublished
                  ? { stem: editing.stem.trim(), points: Math.max(0.25, Math.min(100, Number(editing.points) || 1)), reviewed: false }
                  : {}),
              }
            : x,
        ),
      );
      toast('Đã cập nhật câu hỏi trong kho.', 'success');
      setEditing(null);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setEditBusy(false);
    }
  };

  const deleteQuestion = async (item: Q) => {
    if (deletingId) return;
    const ok = await confirm({
      title: 'Xoá câu hỏi này khỏi kho?',
      message: 'Câu hỏi thuộc bản nháp chưa dùng sẽ bị xoá vĩnh viễn.',
      confirmLabel: 'Xoá câu hỏi',
      tone: 'danger',
    });
    if (!ok) return;
    setDeletingId(item.id);
    try {
      const res = await fetch(`/api/bank/${item.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Chưa xoá được câu hỏi.');
      setSelected((s) => s.filter((id) => id !== item.id));
      const remainingOnPage = items.length - 1;
      setItems((list) => list.filter((x) => x.id !== item.id));
      setTotal((t) => Math.max(0, t - 1));
      toast('Đã xoá câu hỏi.', 'success');
      if (remainingOnPage <= 0 && page > 1) {
        setPage((p) => p - 1);
      } else {
        await loadPage(page, undefined, true);
      }
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setDeletingId(null);
    }
  };

  const createQuiz = async () => {
    if (!composer || busy) return;
    setBusy(true);
    try {
      const res = await fetch('/api/bank/quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionIds: selected, title: composer.title, durationMinutes: composer.minutes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Chưa tạo được đề.');
      toast(`Đã tạo bản nháp "${composer.title}" với ${selected.length} câu.`, 'success');
      router.push(`/quizzes/create?quizId=${data.quiz.id}`);
    } catch (err) {
      toast((err as Error).message, 'danger');
      setBusy(false);
    }
  };

  return (
    <div className="ux sf-page">
      <header className="sf-page-head">
        <div>
          <span className="sf-page-eyebrow">KHO CÂU HỎI</span>
          <h1>Mọi câu hỏi bạn đã soạn, ở một nơi</h1>
          <p>Gắn thẻ để tìm lại nhanh, rồi chọn câu để ghép đề mới. Câu ghép cùng một đề cần chung tài liệu nguồn để trích dẫn luôn kiểm chứng được.</p>
        </div>
      </header>

      <div className="sf-panel bank-filters">
        <label className="sf-field" style={{ flex: 2 }}>Tìm kiếm
          <input
            className="sf-input"
            value={search}
            onChange={(e) => { setPage(1); setSearch(e.target.value); }}
            placeholder="Nội dung, chủ đề hoặc thẻ…  ( / )"
            data-hotkey="/"
          />
        </label>
        <label className="sf-field">Dạng câu
          <select className="sf-input" value={type} onChange={(e) => { setPage(1); setType(e.target.value); }}>
            <option value="all">Tất cả dạng</option>
            {Object.entries(TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="sf-field">Mức độ
          <select className="sf-input" value={level} onChange={(e) => { setPage(1); setLevel(e.target.value); }}>
            <option value="all">Tất cả mức độ</option>
            {Object.entries(DIFFICULTY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="sf-field">Tài liệu nguồn
          <select className="sf-input" value={doc} onChange={(e) => { setPage(1); setDoc(e.target.value); }}>
            <option value="all">Tất cả tài liệu</option>
            {documents.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          </select>
        </label>
        <label className="sf-field">Thẻ
          <select className="sf-input" value={tag} onChange={(e) => { setPage(1); setTag(e.target.value); }}>
            <option value="all">Tất cả thẻ</option>
            {knownTags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
      </div>

      <div className="bank-summary">
        <span>{loading ? 'Đang tải…' : `${visible.length}/${total} câu`}</span>
        {visible.length > 0 && (
          <button type="button" className="sf-chip" onClick={selectAllVisible}>
            Chọn tất cả trang này
          </button>
        )}
        {selected.length > 0 && (
          <button type="button" className="sf-chip" onClick={() => setSelected([])}>
            Bỏ chọn
          </button>
        )}
      </div>

      {loading ? (
        <div style={{ display: 'grid', gap: 12 }}>
          {[0, 1, 2, 3].map((i) => <div key={i} className="sf-skel" style={{ height: 120, borderRadius: 18 }} />)}
        </div>
      ) : !items.length ? (
        <div className="sf-empty">
          <h2>Kho câu hỏi đang trống</h2>
          <p>
            {type !== 'all' || level !== 'all' || doc !== 'all' || tag !== 'all' || trimmedSearch
              ? 'Không có câu nào khớp bộ lọc hiện tại.'
              : 'Tạo đề bằng AI hoặc trình biên soạn — mọi câu hỏi sẽ tự động có mặt ở đây.'}
          </p>
          <a className="sf-pbtn primary" href="/quizzes/create">Tạo đề đầu tiên</a>
        </div>
      ) : (
        <>
          <div className="bank-list" style={totalPages > 1 ? { paddingBottom: 16 } : undefined}>
            {visible.map((item) => {
              const isSelected = selected.includes(item.id);
              return (
                <article key={item.id} className="bank-item sf-reveal" data-selected={isSelected}>
                  <label className="bank-check">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggle(item)}
                      aria-label={`Chọn câu: ${item.stem.slice(0, 60)}`}
                    />
                  </label>
                  <div className="bank-body">
                    <div className="bank-meta">
                      <span className="sf-badge" data-tone="accent">{TYPE_LABELS[item.type] ?? item.type}</span>
                      <span className="sf-badge">{DIFFICULTY_LABELS[item.difficulty] ?? item.difficulty}</span>
                      <span className="sf-badge" data-tone={item.answerOrigin === 'ai_suggested' ? 'warn' : 'good'}>
                        {ORIGIN_LABELS[item.answerOrigin] ?? item.answerOrigin}
                      </span>
                      <span className="bank-src" title={item.documentTitle}>
                        {item.quizTitle} · {item.documentTitle}
                      </span>
                    </div>
                    <div className="bank-stem"><MathText text={item.stem} /></div>
                    <details className="bank-answer">
                      <summary>Đáp án</summary>
                      <div style={{ whiteSpace: 'pre-line' }}><MathText text={item.answer || '—'} /></div>
                    </details>
                    <div className="bank-tags">
                      {item.tags.map((t) => (
                        <span key={t} className="bank-tag">
                          {t}
                          <button type="button" aria-label={`Bỏ thẻ ${t}`} onClick={() => void saveTags(item, item.tags.filter((x) => x !== t))}>
                            ×
                          </button>
                        </span>
                      ))}
                      <input
                        className="bank-tag-input"
                        value={tagDraft[item.id] ?? ''}
                        maxLength={40}
                        placeholder="+ thêm thẻ"
                        aria-label="Thêm thẻ"
                        onChange={(e) => setTagDraft((d) => ({ ...d, [item.id]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addTag(item);
                          }
                        }}
                        onBlur={() => addTag(item)}
                      />
                    </div>
                    <div className="bank-actions">
                      <button type="button" className="sf-pbtn sm" onClick={() => setEditing({ ...item })}>
                        Sửa
                      </button>
                      <button
                        type="button"
                        className="sf-pbtn sm danger"
                        disabled={item.isPublished || deletingId === item.id}
                        title={item.isPublished ? 'Không thể xóa câu hỏi thuộc đề đã xuất bản' : 'Xóa câu hỏi khỏi đề nháp'}
                        onClick={() => void deleteQuestion(item)}
                      >
                        {deletingId === item.id ? 'Đang xóa…' : 'Xóa'}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <nav className="bank-pagination" aria-label="Phân trang kho câu hỏi">
              <button
                type="button"
                className="sf-pbtn sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                ← Trang trước
              </button>
              <span>Trang {page}/{totalPages}</span>
              <button
                type="button"
                className="sf-pbtn sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Trang sau →
              </button>
            </nav>
          )}
        </>
      )}

      <ReducedMotionConfig>
        <AnimatePresence>
          {selected.length > 0 && (
            <motion.div
              key="bank-dock"
              className="bank-dock"
              role="status"
              initial={{ opacity: 0, transform: reduce ? 'none' : 'translate3d(0, 18px, 0) scale(0.96)' }}
              animate={{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)', transition: dockIn }}
              exit={{ opacity: 0, transform: reduce ? 'none' : 'translate3d(0, 18px, 0) scale(0.96)', transition: dockOut }}
            >
              <span><b>{selected.length}</b> câu đã chọn{mixedDocs && ' · khác tài liệu nguồn'}</span>
              <button
                type="button"
                disabled={mixedDocs}
                title={mixedDocs ? 'Chọn các câu cùng một tài liệu nguồn' : undefined}
                onClick={() =>
                  setComposer({
                    title: `Đề tổng hợp ${new Date().getDate()}/${new Date().getMonth() + 1}`,
                    minutes: 30,
                  })
                }
              >
                Tạo đề từ câu đã chọn
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </ReducedMotionConfig>

      <Modal
        open={Boolean(composer)}
        onClose={() => { if (!busy) setComposer(null); }}
        labelledBy="bank-compose-title"
        initialFocusRef={composeTitleRef}
        closeOnBackdrop={!busy}
        closeOnEscape={!busy}
        showCloseButton={false}
      >
        {composer && (
          <form onSubmit={(e) => { e.preventDefault(); void createQuiz(); }}>
            <h2 id="bank-compose-title" style={{ margin: '0 0 6px', fontSize: 18, fontWeight: 850 }}>
              Tạo đề nháp từ {selected.length} câu
            </h2>
            <p className="sf-muted" style={{ marginBottom: 14 }}>
              Câu hỏi được sao chép sang đề mới; đề cũ không thay đổi. Bạn duyệt lại rồi xuất bản như bình thường.
            </p>
            <div style={{ display: 'grid', gap: 10 }}>
              <label className="sf-field">Tên đề
                <input
                  ref={composeTitleRef}
                  className="sf-input"
                  required
                  maxLength={200}
                  value={composer.title}
                  onChange={(e) => setComposer((c) => c && { ...c, title: e.target.value })}
                />
              </label>
              <label className="sf-field">Thời gian (phút)
                <input
                  className="sf-input"
                  type="number"
                  min={1}
                  max={1440}
                  value={composer.minutes}
                  onChange={(e) => setComposer((c) => c && { ...c, minutes: Number(e.target.value) || 30 })}
                />
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
              <button type="button" className="sf-pbtn" onClick={() => setComposer(null)} disabled={busy}>Huỷ</button>
              <button type="submit" className="sf-pbtn primary" disabled={busy || !composer.title.trim()}>
                {busy ? 'Đang tạo…' : 'Tạo đề nháp'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(editing)}
        onClose={() => { if (!editBusy) setEditing(null); }}
        title="Chỉnh sửa câu hỏi"
        closeOnBackdrop={!editBusy}
        closeOnEscape={!editBusy}
        showCloseButton
      >
        {editing && (
          <form onSubmit={(e) => void saveEdit(e)} style={{ display: 'grid', gap: 12, marginTop: 12 }}>
            {editing.isPublished && (
              <p className="sf-muted">
                Đề đã xuất bản: chỉ có thể chỉnh mức độ và chủ đề để bảo vệ dữ liệu bài thi đã phát hành.
              </p>
            )}
            <label className="sf-field">Nội dung câu hỏi
              <textarea
                className="sf-input"
                rows={4}
                required
                maxLength={8000}
                disabled={editing.isPublished}
                value={editing.stem}
                onChange={(e) => setEditing((cur) => cur && { ...cur, stem: e.target.value })}
              />
            </label>
            <div className="sf-row">
              <label className="sf-field">Mức độ
                <select
                  className="sf-input"
                  value={editing.difficulty}
                  onChange={(e) => setEditing((cur) => cur && { ...cur, difficulty: e.target.value })}
                >
                  {Object.entries(DIFFICULTY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="sf-field">Điểm
                <input
                  className="sf-input"
                  type="number"
                  step="0.25"
                  min={0.25}
                  max={100}
                  disabled={editing.isPublished}
                  value={editing.points}
                  onChange={(e) => setEditing((cur) => cur && { ...cur, points: Number(e.target.value) || 1 })}
                />
              </label>
            </div>
            <label className="sf-field">Chủ đề
              <input
                className="sf-input"
                maxLength={200}
                value={editing.topic}
                onChange={(e) => setEditing((cur) => cur && { ...cur, topic: e.target.value })}
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
              <button type="button" className="sf-pbtn" onClick={() => setEditing(null)} disabled={editBusy}>Huỷ</button>
              <button type="submit" className="sf-pbtn primary" disabled={editBusy}>
                {editBusy ? 'Đang lưu…' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
