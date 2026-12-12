import { useMemo, useState } from 'react';
import { EyeOff, Plus } from 'lucide-react';
import { useLedger } from '../data';
import { Transaction } from '../types';
import { formatKRWBare, formatMan, monthKey, txMonth } from '../utils';
import { MonthNav } from './MonthNav';
import { TransactionForm } from './TransactionForm';
import { RecurringForm } from './Recurring';
import { TxRow } from './Transactions';

export const ALLOWANCE_MAJOR = '용돈';

export function Allowance() {
  const { transactions, privateTx, members, userId, recurring } = useLedger();
  const [month, setMonth] = useState(monthKey());
  const [editing, setEditing] = useState<Transaction | null | 'new'>(null);
  const [setup, setSetup] = useState<string | null>(null);

  const given = (uid: string) =>
    transactions
      .filter((t) => t.kind === 'expense' && t.major === ALLOWANCE_MAJOR && t.owner_user_id === uid && txMonth(t.occurred_at) === month)
      .reduce((a, t) => a + t.amount, 0);
  const mine = useMemo(() => privateTx.filter((t) => txMonth(t.occurred_at) === month), [privateTx, month]);
  const spent = mine.reduce((a, t) => a + (t.kind === 'refund' ? -t.amount : t.kind === 'expense' ? t.amount : 0), 0);
  const myGiven = given(userId);
  const left = myGiven - spent;
  const rules = recurring.filter((r) => r.major === ALLOWANCE_MAJOR);
  const me = members.find((m) => m.user_id === userId);

  return (
    <div className="sub-screen">
      <div className="screen-header">
        <h2 className="serif">내 용돈</h2>
        <button className="btn primary" onClick={() => setEditing('new')}>
          <Plus size={16} /> 용돈 지출
        </button>
      </div>
      <MonthNav month={month} setMonth={setMonth} />

      <div className="dash-hero" style={{ paddingTop: 0 }}>
        <span className="dash-net-label">남은 용돈</span>
        <h1 className={`dash-net ${left < 0 ? 'neg' : ''}`}>
          <span className="currency-mark">₩</span>
          {formatKRWBare(left)}
        </h1>
        <div className="dash-delta">
          받은 용돈 {formatMan(myGiven)} · 쓴 돈 {formatMan(spent)}
        </div>
      </div>

      <div className="insight info" style={{ marginBottom: 12 }}>
        <div>
          <div className="insight-title">
            <EyeOff size={14} style={{ verticalAlign: -2 }} /> 여기 내역은 나만 봐요
          </div>
          <div className="insight-body">
            공동 내역에는 "용돈 {formatMan(myGiven)}" 지급만 보이고, 어디에 썼는지는 상대 폰에 아예 내려가지 않아요. 카드 화면에서 "용돈 카드"를 정하면 그 카드 결제는 자동으로 여기로 와요.
          </div>
        </div>
      </div>

      <div className="card">
        <span className="eyebrow">매달 용돈 (반복 지급)</span>
        {members.map((m) => {
          const r = rules.find((x) => x.owner_user_id === m.user_id);
          return (
            <div key={m.user_id} className="cut-row">
              <span className="cut-name">
                {m.display_name}
                {r && <small className="muted"> · 매달 {r.day_of_month}일</small>}
              </span>
              <b className="tabular">{r ? `${formatMan(r.amount)}원` : '설정 안 함'}</b>
              <button className="link-btn" onClick={() => setSetup(m.user_id)}>
                {r ? '바꾸기' : '설정'}
              </button>
            </div>
          );
        })}
        <p className="muted small" style={{ margin: '6px 0 0' }}>
          지급일에 "용돈" 지출이 공동 내역에 자동으로 들어가요. 실제 이체 알림이 오면 이체로 따로 잡혀 두 번 계산되지 않아요.
        </p>
      </div>

      <div className="list">
        {mine.length === 0 ? (
          <div className="empty">이 달의 용돈 지출이 없어요.</div>
        ) : (
          mine.map((t) => <TxRow key={t.id} t={t} onClick={() => setEditing(t)} />)
        )}
      </div>

      {editing && (
        <TransactionForm
          tx={editing === 'new' ? null : editing}
          preset={{ kind: 'expense', private: true }}
          onClose={() => setEditing(null)}
        />
      )}
      {setup && (
        <RecurringForm
          rule={rules.find((r) => r.owner_user_id === setup) ?? null}
          preset={{
            name: `${members.find((m) => m.user_id === setup)?.display_name ?? me?.display_name ?? ''} 용돈`,
            kind: 'expense',
            major: ALLOWANCE_MAJOR,
            minor: members.find((m) => m.user_id === setup)?.display_name ?? null,
            owner_user_id: setup,
            fixed: true,
          }}
          lockCategory
          onClose={() => setSetup(null)}
        />
      )}
    </div>
  );
}
