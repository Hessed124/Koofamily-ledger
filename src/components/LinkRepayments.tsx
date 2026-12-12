// 연결 안 된 상환: "대출상환"으로 분류됐지만 어느 대출인지 모르는 내역 (결제 알림·엑셀)
// 대출만 고르면 원금/이자로 나눠 그 대출에 연결한다. 연결되면 남은 원금이 줄고 상환 기록에 쌓인다.
import { useState } from 'react';
import { Link2 } from 'lucide-react';
import { recordRepayment, useLedger } from '../data';
import { estimateSplit, LoanStatus, localYmd } from '../lib/loanStatus';
import { Loan, Transaction } from '../types';
import { formatKRWBare, formatMan } from '../utils';
import { looksLikeRepayment } from './Loans';
import { Modal } from './Modal';

type Item = { loan: Loan; s: LoanStatus };

/** 연결 안 된 상환 내역 (최근 순) */
export function unlinkedRepayments(transactions: Transaction[]): Transaction[] {
  return transactions.filter((t) => t.kind === 'repayment' && !t.loan_id && !t.business);
}

/** 가장 그럴듯한 대출 (은행·대출 이름·납부일·금액) */
function guess(t: Transaction, items: Item[]): Loan | null {
  const m = looksLikeRepayment({ ...t, kind: 'expense' }, items);
  if (m) return m.loan;
  const text = `${t.merchant} ${t.minor ?? ''} ${t.raw ?? ''}`;
  const byText = items.filter(
    ({ loan }) => (loan.lender && text.includes(loan.lender.replace(/은행$/, ''))) || text.includes(loan.name.slice(0, 4)),
  );
  return byText.length === 1 ? byText[0].loan : null;
}

export function LinkRepaymentsCard({ items }: { items: Item[] }) {
  const { transactions } = useLedger();
  const [open, setOpen] = useState(false);
  const list = unlinkedRepayments(transactions);
  if (!list.length) return null;
  return (
    <>
      <button className="insight warn link-card" style={{ marginBottom: 14 }} onClick={() => setOpen(true)}>
        <Link2 size={18} />
        <div style={{ flex: 1, textAlign: 'left' }}>
          <div className="insight-title">연결 안 된 상환 {list.length}건</div>
          <div className="insight-body">
            어느 대출인지 골라 주세요. 연결해야 남은 원금이 줄고 상환 기록에 쌓여요. ({formatMan(list.reduce((a, t) => a + t.amount, 0))}원)
          </div>
        </div>
      </button>
      {open && <LinkRepaymentsModal list={list} items={items} onClose={() => setOpen(false)} />}
    </>
  );
}

function LinkRepaymentsModal({ list, items, onClose }: { list: Transaction[]; items: Item[]; onClose: () => void }) {
  const { household, members, reload } = useLedger();
  const open = items.filter((i) => !i.loan.closed && !i.loan.payroll_deduction);
  const [choice, setChoice] = useState<Record<string, string>>(() =>
    Object.fromEntries(list.map((t) => [t.id, guess(t, open)?.id ?? ''])),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());

  const link = async (t: Transaction) => {
    const item = open.find((i) => i.loan.id === choice[t.id]);
    if (!household || !item) return;
    setBusy(t.id);
    setError(null);
    try {
      const date = localYmd(t.occurred_at);
      // 은행이 원금/이자를 알려준 내역이면 그대로, 아니면 날수로 추정
      const known = t.principal_part != null && t.interest_part != null && t.principal_part + t.interest_part === t.amount;
      const sp = known ? { principal: t.principal_part!, interest: t.interest_part! } : estimateSplit(item.loan, item.s, t.amount, date);
      await recordRepayment(household.id, item.loan, { date, ...sp, owner: t.owner_user_id, existingTxId: t.id, keepOriginal: true });
      setDone((d) => new Set(d).add(t.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : '연결 실패');
    } finally {
      setBusy(null);
    }
  };

  const linkAll = async () => {
    for (const t of list) if (!done.has(t.id) && choice[t.id]) await link(t);
  };

  const close = () => {
    if (done.size) reload();
    onClose();
  };

  const left = list.filter((t) => !done.has(t.id));
  const ready = left.filter((t) => choice[t.id]).length;

  return (
    <Modal title="연결 안 된 상환" onClose={close}>
      <div className="form">
        <p className="muted small" style={{ margin: 0 }}>
          결제 알림·엑셀에서 "대출 상환"으로 들어왔지만 어느 대출인지 모르는 내역이에요. 대출을 고르면 원금·이자로 나눠 연결해요. 짐작한 대출이 미리 골라져 있어요.
        </p>
        {error && <div className="error">{error}</div>}
        {list.map((t) => {
          const name = members.find((m) => m.user_id === t.owner_user_id)?.display_name;
          const isDone = done.has(t.id);
          return (
            <div key={t.id} className={`link-row ${isDone ? 'done' : ''}`}>
              <div className="link-row-top">
                <span className="muted" style={{ width: 76 }}>
                  {localYmd(t.occurred_at).slice(5).replace('-', '/')} {new Date(t.occurred_at).toTimeString().slice(0, 5)}
                </span>
                <span className="cut-name">
                  {t.merchant}
                  {name ? <small className="muted"> · {name}</small> : null}
                </span>
                <b className="tabular">{formatKRWBare(t.amount)}</b>
              </div>
              {isDone ? (
                <div className="small pos">
                  {open.find((i) => i.loan.id === choice[t.id])?.loan.name}에 연결했어요
                </div>
              ) : (
                <div className="form-row" style={{ alignItems: 'center' }}>
                  <select value={choice[t.id] ?? ''} onChange={(e) => setChoice({ ...choice, [t.id]: e.target.value })}>
                    <option value="">대출 고르기</option>
                    {open.map(({ loan, s }) => (
                      <option key={loan.id} value={loan.id}>
                        {loan.name}
                        {loan.lender ? ` (${loan.lender})` : ''}
                        {s.inGrace ? ' · 거치 중' : ''}
                      </option>
                    ))}
                  </select>
                  <button className="btn" disabled={!choice[t.id] || busy !== null} onClick={() => link(t)}>
                    {busy === t.id ? '연결 중' : '연결'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {left.length > 1 && ready > 1 && (
          <button className="btn primary block" onClick={linkAll} disabled={busy !== null}>
            고른 {ready}건 한꺼번에 연결
          </button>
        )}
        {left.length === 0 && (
          <button className="btn primary block" onClick={close}>
            다 됐어요
          </button>
        )}
        <p className="muted small" style={{ margin: 0 }}>
          거치 중인 대출에 연결하면 전부 이자로 잡혀요. 원금·이자가 은행 앱과 다르면 대출 상세의 상환 기록에서 고칠 수 있어요.
        </p>
      </div>
    </Modal>
  );
}
