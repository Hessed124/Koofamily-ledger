// 분류 관리: 대분류·소분류 추가 / 이름 바꾸기 / 삭제. 기본 목록은 뱅크샐러드 분류를 따른다.
import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { addCategory, deleteCategory, renameCategory, updateCategory, useLedger } from '../data';
import { colorOf } from '../../supabase/functions/_shared/categories.ts';
import { Category } from '../types';

type Kind = 'expense' | 'income';

export function Categories() {
  const { household, categories, transactions, privateTx, reload } = useLedger();
  const [kind, setKind] = useState<Kind>('expense');
  const [open, setOpen] = useState<string | null>(null);
  /** 이름 바꾸는 중: 대분류면 minor '' */
  const [editing, setEditing] = useState<{ major: string; minor: string; text: string } | null>(null);
  const [adding, setAdding] = useState<{ major: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [ordering, setOrdering] = useState(false);
  const bySort = (a: Category, b: Category) => a.sort - b.sort;
  const majors = categories.filter((c) => c.kind === kind && c.minor === '').sort(bySort);
  const minorsOf = (major: string) => categories.filter((c) => c.kind === kind && c.major === major && c.minor !== '').sort(bySort);

  /** 같은 줄 안에서 한 칸 위·아래로. 순서를 10, 20, 30… 으로 다시 매긴다 */
  const move = (list: Category[], i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    const changed = next.map((c, k) => ({ c, sort: (k + 1) * 10 })).filter(({ c, sort }) => c.sort !== sort);
    run(() => Promise.all(changed.map(({ c, sort }) => updateCategory(c.id, { sort }))));
  };
  const arrows = (list: Category[], i: number) => (
    <span className="order-btns" onClick={(e) => e.stopPropagation()}>
      <button className="icon-btn" aria-label="위로" disabled={busy || i === 0} onClick={() => move(list, i, -1)}>
        <ArrowUp size={16} />
      </button>
      <button className="icon-btn" aria-label="아래로" disabled={busy || i === list.length - 1} onClick={() => move(list, i, 1)}>
        <ArrowDown size={16} />
      </button>
    </span>
  );

  // 불러온 내역(최근 13개월) 기준 건수
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of [...transactions, ...privateTx]) {
      if (t.business) continue;
      const k = t.kind === 'income' ? 'income' : t.kind === 'expense' || t.kind === 'refund' ? 'expense' : null;
      if (!k) continue;
      m.set(`${k}|${t.major}|`, (m.get(`${k}|${t.major}|`) ?? 0) + 1);
      if (t.minor) m.set(`${k}|${t.major}|${t.minor}`, (m.get(`${k}|${t.major}|${t.minor}`) ?? 0) + 1);
    }
    return m;
  }, [transactions, privateTx]);
  const count = (major: string, minor = '') => counts.get(`${kind}|${major}|${minor}`) ?? 0;

  const run = async (fn: () => Promise<unknown>) => {
    if (!household) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      await reload();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했어요');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveRename = async () => {
    if (!editing || !household) return;
    const { major, minor, text } = editing;
    const name = text.trim();
    if (!name || name === (minor || major)) return setEditing(null);
    const exists = minor
      ? minorsOf(major).some((c) => c.minor === name)
      : majors.some((c) => c.major === name);
    if (exists && !confirm(`"${name}"이(가) 이미 있어요. 두 분류를 합칠까요?`)) return;
    const ok = await run(() =>
      minor ? renameCategory(household.id, kind, major, minor, major, name) : renameCategory(household.id, kind, major, '', name, ''),
    );
    if (ok) {
      if (!minor && open === major) setOpen(name);
      setEditing(null);
    }
  };

  const remove = async (major: string, minor = '') => {
    if (!household) return;
    const n = count(major, minor);
    const fallback = kind === 'income' ? '기타수입' : '미분류';
    const msg = minor
      ? `"${major} › ${minor}" 소분류를 지울까요?${n ? `\n내역 ${n}건은 "${major}"로만 남아요.` : ''}`
      : `"${major}" 대분류를 지울까요? 소분류도 함께 지워져요.${n ? `\n내역 ${n}건은 "${fallback}"로 바뀌어요.` : ''}${kind === 'expense' ? '\n이 분류의 예산도 지워져요.' : ''}`;
    if (!confirm(msg)) return;
    await run(() => deleteCategory(household.id, kind, major, minor));
  };

  const saveAdd = async () => {
    if (!adding || !household) return;
    const name = adding.text.trim();
    if (!name) return setAdding(null);
    const ok = await run(() => (adding.major ? addCategory(household.id, kind, adding.major, name) : addCategory(household.id, kind, name)));
    if (ok) {
      if (!adding.major) setOpen(name);
      setAdding(null);
    }
  };

  const nameInput = (value: string, onChange: (v: string) => void, onSave: () => void, onCancel: () => void, placeholder: string) => (
    <form
      className="cat-edit"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <input autoFocus value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={20} />
      <button type="submit" className="btn primary" disabled={busy}>
        저장
      </button>
      <button type="button" className="btn" onClick={onCancel}>
        취소
      </button>
    </form>
  );

  const toggleFlag = (c: Category) =>
    run(() => updateCategory(c.id, kind === 'income' ? { regular: !c.regular } : { fixed: !c.fixed }));

  return (
    <div className="sub-screen">
      <h2 className="serif">분류 관리</h2>
      <p className="muted small">
        뱅크샐러드 분류를 따라요. 엑셀에서 처음 보는 분류가 나오면 자동으로 추가돼요. 이름을 바꾸면 지난 내역·예산도 함께 바뀌고, 다음 엑셀부터 바뀐 이름으로 들어와요.
      </p>

      <div className="segmented" style={{ marginBottom: 12 }}>
        <button className={kind === 'expense' ? 'active' : ''} onClick={() => setKind('expense')}>
          지출
        </button>
        <button className={kind === 'income' ? 'active' : ''} onClick={() => setKind('income')}>
          수입
        </button>
      </div>

      <div className="order-bar">
        <span className="muted small">{ordering ? '화살표로 순서를 바꿔요. 내역·예산 화면에도 이 순서로 나와요.' : ''}</span>
        <button className={`btn ${ordering ? 'primary' : ''}`} onClick={() => setOrdering(!ordering)}>
          {ordering ? '완료' : '순서 바꾸기'}
        </button>
      </div>

      {error && <div className="error">{error}</div>}

      <div className="list cat-list">
        {majors.map((c, ci) => {
          const isOpen = open === c.major;
          const subs = minorsOf(c.major);
          return (
            <div key={c.id} className={`cat-group ${isOpen ? 'open' : ''}`}>
              {editing && editing.major === c.major && editing.minor === '' ? (
                nameInput(editing.text, (text) => setEditing({ ...editing, text }), saveRename, () => setEditing(null), '대분류 이름')
              ) : (
                <div className="cat-row" onClick={() => setOpen(isOpen ? null : c.major)}>
                  <span className="legend-dot" style={{ background: colorOf(c.major, kind) }} />
                  <span className="cat-name">{c.major}</span>
                  <span className="muted small">
                    {subs.length ? `소분류 ${subs.length}` : ''}
                    {count(c.major) ? ` · ${count(c.major)}건` : ''}
                  </span>
                  {ordering && arrows(majors, ci)}
                  {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                </div>
              )}
              {isOpen && (
                <div className="cat-body">
                  <div className="cat-actions">
                    <label className="checkbox-row small">
                      <input type="checkbox" checked={kind === 'income' ? c.regular : c.fixed} onChange={() => toggleFlag(c)} disabled={busy} />
                      {kind === 'income' ? '정기 수입' : '고정비'}
                    </label>
                    {!c.system && (
                      <>
                        <button className="link-btn" onClick={() => setEditing({ major: c.major, minor: '', text: c.major })}>
                          <Pencil size={14} /> 이름
                        </button>
                        <button className="link-btn neg" onClick={() => remove(c.major)} disabled={busy}>
                          <Trash2 size={14} /> 삭제
                        </button>
                      </>
                    )}
                  </div>
                  {subs.map((s, si) =>
                    editing && editing.major === c.major && editing.minor === s.minor ? (
                      <div key={s.id}>
                        {nameInput(editing.text, (text) => setEditing({ ...editing, text }), saveRename, () => setEditing(null), '소분류 이름')}
                      </div>
                    ) : (
                      <div key={s.id} className="cat-sub">
                        <span>{s.minor}</span>
                        <span className="muted small">{count(c.major, s.minor) ? `${count(c.major, s.minor)}건` : ''}</span>
                        {ordering ? (
                          arrows(subs, si)
                        ) : (
                          <>
                        <button className="icon-btn" aria-label="이름 바꾸기" onClick={() => setEditing({ major: c.major, minor: s.minor, text: s.minor })}>
                          <Pencil size={14} />
                        </button>
                        <button className="icon-btn" aria-label="삭제" onClick={() => remove(c.major, s.minor)} disabled={busy}>
                          <Trash2 size={14} />
                        </button>
                          </>
                        )}
                      </div>
                    ),
                  )}
                  {adding && adding.major === c.major ? (
                    nameInput(adding.text, (text) => setAdding({ ...adding, text }), saveAdd, () => setAdding(null), '새 소분류 이름')
                  ) : (
                    <button className="link-btn" onClick={() => setAdding({ major: c.major, text: '' })}>
                      <Plus size={14} /> 소분류 추가
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {adding && adding.major === '' ? (
        nameInput(adding.text, (text) => setAdding({ ...adding, text }), saveAdd, () => setAdding(null), '새 대분류 이름')
      ) : (
        <button className="btn block" style={{ marginTop: 12 }} onClick={() => setAdding({ major: '', text: '' })}>
          <Plus size={16} /> 대분류 추가
        </button>
      )}
    </div>
  );
}
