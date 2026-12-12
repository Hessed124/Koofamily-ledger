import { FormEvent, useState } from 'react';
import { deleteTransaction, learnMerchant, saveTransaction, useLedger } from '../data';
import { EXPENSE_GROUPS, INCOME_GROUPS, categorize, groupOf } from '../../supabase/functions/_shared/categories.ts';
import { Kind, Scope, Transaction } from '../types';
import { toLocalInput } from '../utils';
import { Modal } from './Modal';

export function TransactionForm({ tx, onClose }: { tx: Transaction | null; onClose: () => void }) {
  const { household, userId, members } = useLedger();
  const [kind, setKind] = useState<Kind>(tx?.kind ?? 'expense');
  const [amount, setAmount] = useState(tx ? String(tx.amount) : '');
  const [merchant, setMerchant] = useState(tx?.merchant ?? '');
  const [major, setMajor] = useState(tx?.major ?? '식비');
  const [minor, setMinor] = useState(tx?.minor ?? '');
  const [when, setWhen] = useState(toLocalInput(tx?.occurred_at ?? new Date().toISOString()));
  const [owner, setOwner] = useState(tx?.owner_user_id ?? userId);
  const [scope, setScope] = useState<Scope>(tx?.scope ?? 'shared');
  const [fixed, setFixed] = useState(tx?.fixed ?? false);
  const [memo, setMemo] = useState(tx?.memo ?? '');
  const [learn, setLearn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groups = kind === 'income' ? INCOME_GROUPS : EXPENSE_GROUPS;
  const group = groups.find((g) => g.major === major);

  const pickMajor = (m: string) => {
    setMajor(m);
    setMinor('');
    if (kind === 'expense') setFixed(!!groupOf(m).fixed);
  };

  const onMerchantBlur = () => {
    if (tx || kind !== 'expense' || !merchant.trim()) return;
    const c = categorize(merchant);
    if (c.major !== '미분류') {
      setMajor(c.major);
      setMinor(c.minor ?? '');
      setFixed(c.fixed);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!household) return;
    const n = Number(amount.replace(/[^0-9]/g, ''));
    if (!n) return setError('금액을 입력해 주세요');
    setBusy(true);
    setError(null);
    try {
      await saveTransaction(
        household.id,
        {
          kind,
          amount: n,
          merchant: merchant.trim(),
          major: kind === 'transfer' ? '이체' : major,
          minor: minor || null,
          occurred_at: new Date(when).toISOString(),
          owner_user_id: owner,
          scope,
          fixed: kind === 'expense' ? fixed : false,
          memo: memo.trim() || null,
          method: tx?.method ?? null,
          source: tx?.source ?? 'manual',
        },
        tx?.id,
      );
      // 카테고리를 바꿨으면 가맹점 규칙 학습
      if (kind === 'expense' && learn && merchant.trim() && (!tx || tx.major !== major || tx.minor !== (minor || null))) {
        await learnMerchant(household.id, merchant, major, minor || null, fixed);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장 실패');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!tx || !confirm('이 내역을 삭제할까요?')) return;
    setBusy(true);
    try {
      await deleteTransaction(tx.id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={tx ? '내역 수정' : '내역 추가'} onClose={onClose}>
      <form onSubmit={submit} className="form">
        <div className="segmented">
          {(
            [
              ['expense', '지출'],
              ['income', '수입'],
              ['transfer', '이체'],
            ] as [Kind, string][]
          ).map(([v, l]) => (
            <button
              type="button"
              key={v}
              className={kind === v ? 'active' : ''}
              onClick={() => {
                setKind(v);
                setMajor(v === 'income' ? '급여' : v === 'expense' ? '식비' : '이체');
                setMinor('');
              }}
            >
              {l}
            </button>
          ))}
        </div>

        <label>
          금액
          <div className="amount-input">
            <input
              inputMode="numeric"
              value={amount ? Number(amount.replace(/[^0-9]/g, '')).toLocaleString('ko-KR') : ''}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="0"
              autoFocus={!tx}
            />
            <span className="amount-suffix">원</span>
          </div>
        </label>

        <label>
          {kind === 'income' ? '어디서' : '가맹점'}
          <input value={merchant} onChange={(e) => setMerchant(e.target.value)} onBlur={onMerchantBlur} placeholder="예: 스타벅스" />
        </label>

        {kind !== 'transfer' && (
          <>
            <div className="field-label">카테고리</div>
            <div className="quick-chips">
              {groups.map((g) => (
                <button
                  type="button"
                  key={g.major}
                  className={`quick-chip ${major === g.major ? 'active' : ''}`}
                  onClick={() => pickMajor(g.major)}
                >
                  {g.major}
                </button>
              ))}
            </div>
            {group && group.items.length > 0 && (
              <div className="quick-chips">
                {group.items.map((m) => (
                  <button
                    type="button"
                    key={m}
                    className={`quick-chip small ${minor === m ? 'active' : ''}`}
                    onClick={() => setMinor(minor === m ? '' : m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        <label>
          날짜·시간
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </label>

        {members.length > 1 && (
          <>
            <div className="field-label">누가</div>
            <div className="segmented">
              {members.map((m) => (
                <button type="button" key={m.user_id} className={owner === m.user_id ? 'active' : ''} onClick={() => setOwner(m.user_id)}>
                  {m.display_name}
                </button>
              ))}
            </div>
          </>
        )}

        {kind === 'expense' && (
          <>
            <label className="checkbox-row">
              <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
              고정비 (매달 나가는 돈)
            </label>
            <label className="checkbox-row">
              <input type="checkbox" checked={scope === 'personal'} onChange={(e) => setScope(e.target.checked ? 'personal' : 'shared')} />
              개인 용돈에서 쓴 돈
            </label>
            {merchant.trim() && (
              <label className="checkbox-row">
                <input type="checkbox" checked={learn} onChange={(e) => setLearn(e.target.checked)} />
                "{merchant.trim()}"은(는) 다음부터 이 카테고리로
              </label>
            )}
          </>
        )}

        <label>
          메모
          <input value={memo} onChange={(e) => setMemo(e.target.value)} />
        </label>

        {tx?.raw && (
          <details className="raw-box">
            <summary>받은 알림 원문</summary>
            <pre>{tx.raw}</pre>
          </details>
        )}

        {error && <div className="error">{error}</div>}
        <div className="form-actions">
          {tx && (
            <button type="button" className="btn" style={{ color: 'var(--neg)' }} onClick={remove} disabled={busy}>
              삭제
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
