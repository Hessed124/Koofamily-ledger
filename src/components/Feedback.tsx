import { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Info, Lightbulb } from 'lucide-react';
import { useLedger } from '../data';
import { Insight, buildInsights, cutCandidates, detectSubscriptions, summarize } from '../insights';
import { colorOf } from '../../supabase/functions/_shared/categories.ts';
import { formatMan, monthKey } from '../utils';
import { cardInsights } from '../lib/cards';
import { MonthNav, ScreenProps } from './MonthNav';
import { useLoanSummaries } from './Loans';

const TONE = {
  warn: { Icon: AlertTriangle, cls: 'warn' },
  tip: { Icon: Lightbulb, cls: 'tip' },
  info: { Icon: Info, cls: 'info' },
  good: { Icon: CheckCircle2, cls: 'good' },
} as const;

export function InsightCard({ insight }: { insight: Insight }) {
  const { Icon, cls } = TONE[insight.tone];
  return (
    <div className={`insight ${cls}`}>
      <Icon size={18} className="insight-icon" />
      <div>
        <div className="insight-title">{insight.title}</div>
        <div className="insight-body">{insight.body}</div>
        {insight.saving ? <div className="insight-saving">아낄 수 있는 돈 약 {formatMan(insight.saving)}원/월</div> : null}
      </div>
    </div>
  );
}

export function Feedback({ month, setMonth }: ScreenProps) {
  const { transactions, budgets, members, cards, cardUsage } = useLedger();
  const loanItems = useLoanSummaries();
  const insights = useMemo(
    () => [
      ...buildInsights(transactions, month, budgets, members, new Date(), loanItems),
      ...(month === monthKey() ? cardInsights(cards, cardUsage.thisMonth, members, cardUsage.year) : []),
    ],
    [transactions, month, budgets, members, loanItems, cards, cardUsage],
  );
  const cuts = useMemo(() => cutCandidates(transactions, month), [transactions, month]);
  const subs = useMemo(() => detectSubscriptions(transactions, month), [transactions, month]);
  const cur = useMemo(() => summarize(transactions, month), [transactions, month]);
  const topMerchants = [...cur.byMerchant.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 8);
  const totalSaving = insights.reduce((a, i) => a + (i.saving ?? 0), 0);

  return (
    <div className="screen">
      <div className="screen-header">
        <h1 className="serif">피드백</h1>
      </div>
      <MonthNav month={month} setMonth={setMonth} />

      {totalSaving > 0 && (
        <div className="card saving-hero">
          <span className="eyebrow">이번 달 줄일 수 있는 돈</span>
          <div className="saving-amount">약 {formatMan(totalSaving)}원</div>
          <p className="muted small">아래 항목을 조금씩만 줄여도 이만큼 남길 수 있어요.</p>
        </div>
      )}

      {insights.length === 0 ? (
        <div className="empty">
          아직 분석할 내역이 부족해요.
          <br />
          한 달 정도 쌓이면 평소와 비교한 피드백을 드려요.
        </div>
      ) : (
        <div className="insight-list">
          {insights.map((i, k) => (
            <InsightCard key={k} insight={i} />
          ))}
        </div>
      )}

      {cuts.length > 0 && (
        <div className="card">
          <span className="eyebrow">줄이면 좋은 곳 (변동비)</span>
          {cuts.map((c) => (
            <div key={c.major} className="cut-row">
              <span className="legend-dot" style={{ background: colorOf(c.major) }} />
              <span className="cut-name">{c.major}</span>
              <span className="tabular">{formatMan(c.amount)}원</span>
              <span className={`cut-delta tabular ${c.over > 0 ? 'neg' : 'pos'}`}>
                {c.over === 0 ? '' : `${c.over > 0 ? '▲' : '▼'} ${formatMan(Math.abs(c.over))}`}
              </span>
            </div>
          ))}
          <p className="muted small" style={{ margin: '8px 0 0' }}>▲▼ 는 최근 3개월 평균과 비교한 값이에요.</p>
        </div>
      )}

      {topMerchants.length > 0 && (
        <div className="card">
          <span className="eyebrow">가장 많이 쓴 곳</span>
          {topMerchants.map(([name, v], i) => (
            <div key={name} className="cut-row">
              <span className="rank">{i + 1}</span>
              <span className="cut-name">{name}</span>
              <span className="muted small">{v.count}회</span>
              <span className="tabular">{formatMan(v.amount)}원</span>
            </div>
          ))}
        </div>
      )}

      {subs.length > 0 && (
        <div className="card">
          <span className="eyebrow">매달 나가는 돈 (자동 감지)</span>
          {subs.map((s) => (
            <div key={s.merchant} className="cut-row">
              <span className="cut-name">{s.merchant}</span>
              <span className="muted small">{s.months}개월째</span>
              <span className="tabular">{formatMan(s.amount)}원</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
