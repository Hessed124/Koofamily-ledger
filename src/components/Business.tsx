import { FormEvent, useMemo, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { updateHousehold, useLedger } from '../data';
import { summarize } from '../insights';
import { Transaction } from '../types';
import { formatKRWBare, formatMan, monthKey, shiftMonth, txMonth } from '../utils';
import { MonthNav } from './MonthNav';
import { TransactionForm, TxPreset } from './TransactionForm';
import { TxRow } from './Transactions';

export function Business() {
  const { transactions, household, reload } = useLedger();
  const [month, setMonth] = useState(monthKey());
  const [editing, setEditing] = useState<Transaction | null | 'new'>(null);
  const [preset, setPreset] = useState<TxPreset | undefined>();
  const [rate, setRate] = useState(String(household?.business_tax_rate ?? 10));
  const [keywords, setKeywords] = useState((household?.business_keywords ?? []).join(', '));
  const [saved, setSaved] = useState(false);

  const s = useMemo(() => summarize(transactions, month).business, [transactions, month]);
  const avg = useMemo(() => {
    const vals = [0, 1, 2].map((i) => summarize(transactions, shiftMonth(month, -i)).business).filter((b) => b.count > 0);
    return vals.length ? vals.reduce((a, b) => a + b.toHousehold, 0) / vals.length : 0;
  }, [transactions, month]);
  const list = transactions.filter((t) => t.business && txMonth(t.occurred_at) === month);

  const add = (kind: 'income' | 'expense') => {
    setPreset({ kind, business: true });
    setEditing('new');
  };

  const saveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!household) return;
    await updateHousehold(household.id, {
      business_tax_rate: Math.min(50, Math.max(0, Number(rate) || 0)),
      business_keywords: keywords
        .split(/[,\n]/)
        .map((k) => k.trim())
        .filter(Boolean),
    });
    await reload();
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  return (
    <div className="sub-screen">
      <div className="screen-header">
        <h2 className="serif">사업</h2>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn" onClick={() => add('expense')}>
            <Minus size={16} /> 사업지출
          </button>
          <button className="btn primary" onClick={() => add('income')}>
            <Plus size={16} /> 매출 입금
          </button>
        </div>
      </div>
      <MonthNav month={month} setMonth={setMonth} />

      <div className="dash-hero" style={{ paddingTop: 0 }}>
        <span className="dash-net-label">이번 달 순이익</span>
        <h1 className={`dash-net ${s.net < 0 ? 'neg' : ''}`}>
          <span className="currency-mark">₩</span>
          {formatKRWBare(s.net)}
        </h1>
        <div className="dash-delta">
          매출 {formatMan(s.revenue)} − 사업지출 {formatMan(s.expense)}
        </div>
      </div>

      <div className="card">
        <div className="metric">
          <span>세금용으로 떼어둘 돈 (매출의 {household?.business_tax_rate ?? 10}%)</span>
          <strong>{formatMan(s.tax)}원</strong>
        </div>
        <div className="metric">
          <span>
            <b>가정 수입으로 들어가는 돈</b>
          </span>
          <strong className="pos">{formatMan(s.toHousehold)}원</strong>
        </div>
        <div className="metric">
          <span>최근 3개월 평균 (가정 수입)</span>
          <strong>{formatMan(avg)}원</strong>
        </div>
        <p className="muted small" style={{ margin: '6px 0 0' }}>
          가정 쪽에는 "사업소득" 한 줄만 들어가요. 매출이 여러 번 나눠 들어와도 여기서 월 합계로 봐요. 부가세(1·7월)와 종합소득세(5월) 신고 달에 흔들리지 않도록 떼어둘 돈을 따로 보여줘요.
        </p>
      </div>

      <div className="list">
        {list.length === 0 ? (
          <div className="empty">이 달의 사업 내역이 없어요.</div>
        ) : (
          list.map((t) => (
            <TxRow
              key={t.id}
              t={t}
              onClick={() => {
                setPreset(undefined);
                setEditing(t);
              }}
            />
          ))
        )}
      </div>

      <form className="card form" onSubmit={saveSettings} style={{ marginTop: 16 }}>
        <span className="eyebrow">사업 설정</span>
        <label>
          세금으로 떼어둘 비율 (매출의 %)
          <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
        </label>
        <label>
          사업 계좌 알림을 알아보는 말
          <input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="예: 기업은행, 123-456 (쉼표로 구분)" />
        </label>
        <p className="muted small" style={{ margin: 0 }}>
          사업 계좌 은행 앱의 입출금 알림에 이 말이 들어 있으면 자동으로 사업 매출·지출로 들어가요. 매크로드로이드 트리거에 그 은행 앱을 추가해 주세요. 계좌 끝자리처럼 다른 계좌와 겹치지 않는 말이 좋아요.
        </p>
        <button className="btn primary" disabled={!household}>
          {saved ? '저장했어요' : '저장'}
        </button>
      </form>

      {editing && (
        <TransactionForm
          tx={editing === 'new' ? null : editing}
          preset={preset}
          onClose={() => {
            setEditing(null);
            setPreset(undefined);
          }}
        />
      )}
    </div>
  );
}
