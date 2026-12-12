import { useMemo } from 'react';
import { useLedger } from '../data';
import { sortedEntries, summarize } from '../insights';
import { EXPENSE_GROUPS, colorOf } from '../../supabase/functions/_shared/categories.ts';
import { formatMan, shiftMonth } from '../utils';
import { MonthNav, ScreenProps } from './MonthNav';

interface Node {
  id: string;
  label: string;
  value: number;
  color: string;
  col: 0 | 1 | 2;
}
interface Link {
  from: string;
  to: string;
  value: number;
  color: string;
}

/** 수입 → 고정비/변동비/남은 돈 → 카테고리 로 흐르는 생키 차트 */
function Sankey({ nodes, links }: { nodes: Node[]; links: Link[] }) {
  const W = 360;
  const NW = 10;
  const GAP = 10;
  const cols = [0, 1, 2].map((c) => nodes.filter((n) => n.col === c));
  const maxCount = Math.max(...cols.map((c) => c.length));
  const H = Math.max(300, maxCount * 40);
  const colTotal = cols.map((c) => c.reduce((a, n) => a + n.value, 0));
  const scale = Math.min(...cols.map((c, i) => (c.length ? (H - GAP * (c.length - 1)) / colTotal[i] : Infinity)));
  const xs = [0, W / 2 - NW / 2, W - NW - 92];

  const pos = new Map<string, { x: number; y: number; h: number; outY: number; inY: number }>();
  cols.forEach((c, ci) => {
    const used = c.reduce((a, n) => a + n.value * scale, 0) + GAP * (c.length - 1);
    let y = (H - used) / 2;
    for (const n of c) {
      const h = Math.max(2, n.value * scale);
      pos.set(n.id, { x: xs[ci], y, h, outY: y, inY: y });
      y += h + GAP;
    }
  });

  return (
    <svg viewBox={`-2 -4 ${W + 4} ${H + 8}`} className="sankey" role="img" aria-label="돈의 흐름">
      {links.map((l, i) => {
        const a = pos.get(l.from)!;
        const b = pos.get(l.to)!;
        const h = l.value * scale;
        const y0 = a.outY + h / 2;
        const y1 = b.inY + h / 2;
        a.outY += h;
        b.inY += h;
        const x0 = a.x + NW;
        const x1 = b.x;
        const mx = (x0 + x1) / 2;
        return (
          <path
            key={i}
            d={`M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1}`}
            stroke={l.color}
            strokeOpacity={0.28}
            strokeWidth={Math.max(1, h)}
            fill="none"
          >
            <title>{`${l.from} → ${l.to}: ${l.value.toLocaleString('ko-KR')}원`}</title>
          </path>
        );
      })}
      {nodes.map((n) => {
        const p = pos.get(n.id)!;
        const tx = p.x + NW + 6;
        return (
          <g key={n.id}>
            <rect x={p.x} y={p.y} width={NW} height={p.h} rx={2} fill={n.color} />
            {p.h >= 5 || n.col !== 2 ? (
              <text x={tx} y={p.y + p.h / 2} dominantBaseline="middle" className="sankey-label" textAnchor="start">
                <tspan className="sankey-name">{n.label}</tspan>
                <tspan className="sankey-value" dx={4}>
                  {formatMan(n.value)}
                </tspan>
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

export function Flow({ month, setMonth }: ScreenProps) {
  const { transactions } = useLedger();
  const cur = useMemo(() => summarize(transactions, month), [transactions, month]);

  const { nodes, links } = useMemo(() => {
    const fixedMajors = new Set(EXPENSE_GROUPS.filter((g) => g.fixed).map((g) => g.major));
    const nodes: Node[] = [];
    const links: Link[] = [];
    const income = cur.income;
    const outflow = cur.expense + cur.repayment;
    const deficit = Math.max(0, outflow - income);
    const saved = Math.max(0, income - outflow);

    if (income > 0) nodes.push({ id: 'income', label: '수입', value: income, color: 'var(--pos)', col: 0 });
    if (deficit > 0) nodes.push({ id: 'deficit', label: '모아둔 돈', value: deficit, color: 'var(--neg)', col: 0 });

    const mids: [string, string, number, string][] = [
      ['fixed', '고정비', cur.fixed, 'var(--ink-muted)'],
      ['variable', '변동비', cur.variable, 'var(--accent)'],
      ['repay', '대출 상환', cur.repayment, '#4A6A8A'],
      ['saved', '남은 돈', saved, 'var(--pos)'],
    ];
    const sources = nodes.map((n) => ({ id: n.id, left: n.value }));
    for (const [id, label, value, color] of mids) {
      if (value <= 0) continue;
      nodes.push({ id, label, value, color, col: 1 });
      // 수입 → 모아둔 돈 순으로 채운다
      let need = value;
      for (const s of sources) {
        if (need <= 0) break;
        const take = Math.min(need, s.left);
        if (take > 0) {
          links.push({ from: s.id, to: id, value: take, color });
          s.left -= take;
          need -= take;
        }
      }
    }

    // 카테고리 (상위 7개 + 기타)
    const entries = sortedEntries(cur.byMajor);
    const top = entries.slice(0, 7);
    const rest = entries.slice(7);
    const cats: [string, number][] = top.map(([m, v]) => [m, v]);
    for (const [m, v] of rest) {
      const key = fixedMajors.has(m) ? '기타 고정' : '기타';
      const found = cats.find((c) => c[0] === key);
      if (found) found[1] += v;
      else cats.push([key, v]);
    }
    for (const [m, v] of cats) {
      nodes.push({ id: `c:${m}`, label: m, value: v, color: colorOf(m), col: 2 });
    }
    // 카테고리별 고정/변동 분리
    const split = new Map<string, { fixed: number; variable: number }>();
    for (const t of transactions) {
      if ((t.kind !== 'expense' && t.kind !== 'refund') || t.business || !t.occurred_at || new Date(t.occurred_at).getMonth() + 1 !== Number(month.slice(5))) continue;
      if (new Date(t.occurred_at).getFullYear() !== Number(month.slice(0, 4))) continue;
      const key = top.some(([m]) => m === t.major) ? t.major : fixedMajors.has(t.major) ? '기타 고정' : '기타';
      const s = split.get(key) ?? { fixed: 0, variable: 0 };
      const v = t.kind === 'refund' ? -t.amount : t.amount;
      if (t.fixed) s.fixed += v;
      else s.variable += v;
      split.set(key, s);
    }
    for (const [m, s] of split) {
      if (s.fixed > 0) links.push({ from: 'fixed', to: `c:${m}`, value: s.fixed, color: colorOf(m) });
      if (s.variable > 0) links.push({ from: 'variable', to: `c:${m}`, value: s.variable, color: colorOf(m) });
    }
    // 대출 상환 → 원금(빚 줄임) / 이자
    if (cur.repayPrincipal > 0) {
      nodes.push({ id: 'r:principal', label: '원금 상환', value: cur.repayPrincipal, color: '#4A6A8A', col: 2 });
      links.push({ from: 'repay', to: 'r:principal', value: cur.repayPrincipal, color: '#4A6A8A' });
    }
    if (cur.repayInterest > 0) {
      nodes.push({ id: 'r:interest', label: '대출 이자', value: cur.repayInterest, color: '#8AA4C0', col: 2 });
      links.push({ from: 'repay', to: 'r:interest', value: cur.repayInterest, color: '#8AA4C0' });
    }
    // 오른쪽 열 순서: 고정비에서 오는 것 먼저
    const right = nodes.filter((n) => n.col === 2 && !n.id.startsWith('r:'));
    const repayNodes = nodes.filter((n) => n.id.startsWith('r:'));
    right.sort((a, b) => {
      const af = split.get(a.label)?.fixed ?? 0;
      const bf = split.get(b.label)?.fixed ?? 0;
      return bf / b.value - af / a.value || b.value - a.value;
    });
    return { nodes: [...nodes.filter((n) => n.col !== 2), ...right, ...repayNodes], links };
  }, [cur, transactions, month]);

  // 최근 6개월 추이
  const trend = useMemo(
    () =>
      Array.from({ length: 6 }, (_, i) => {
        const m = shiftMonth(month, i - 5);
        const s = summarize(transactions, m);
        return { m, income: s.income, expense: s.expense, fixed: s.fixed };
      }),
    [transactions, month],
  );
  const maxV = Math.max(1, ...trend.map((t) => Math.max(t.income, t.expense)));

  return (
    <div className="screen">
      <div className="screen-header">
        <h1 className="serif">돈의 흐름</h1>
      </div>
      <MonthNav month={month} setMonth={setMonth} />

      <div className="card">
        <span className="eyebrow">들어온 돈 → 나간 돈</span>
        {cur.expense === 0 && cur.income === 0 && cur.repayment === 0 ? (
          <div className="empty">이 달의 내역이 없어요.</div>
        ) : (
          <>
            <Sankey nodes={nodes} links={links} />
            <p className="muted small" style={{ margin: '8px 0 0' }}>
              {cur.income > 0
                ? `수입 ${formatMan(cur.income)}원 중 고정비 ${Math.round((cur.fixed / cur.income) * 100)}%, 변동비 ${Math.round(
                    (cur.variable / cur.income) * 100,
                  )}%${cur.repayment ? `, 대출 상환 ${Math.round((cur.repayment / cur.income) * 100)}%(원금 ${formatMan(cur.repayPrincipal)} · 이자 ${formatMan(cur.repayInterest)})` : ''}${cur.net >= 0 ? `, 남은 돈 ${Math.round((cur.net / cur.income) * 100)}%` : ''}.`
                : '이 달에 기록된 수입이 없어요. 급여 입금 알림이 오거나 직접 입력하면 흐름이 완성돼요.'}
            </p>
          </>
        )}
      </div>

      <div className="card">
        <span className="eyebrow">최근 6개월</span>
        <div className="trend">
          {trend.map((t) => (
            <div key={t.m} className={`trend-col ${t.m === month ? 'active' : ''}`}>
              <div className="trend-bars">
                <div className="trend-bar income" style={{ height: `${(t.income / maxV) * 100}%` }} title={`수입 ${formatMan(t.income)}`} />
                <div className="trend-bar expense" style={{ height: `${(t.expense / maxV) * 100}%` }} title={`지출 ${formatMan(t.expense)}`}>
                  <div className="trend-bar-fixed" style={{ height: `${t.expense ? (t.fixed / t.expense) * 100 : 0}%` }} />
                </div>
              </div>
              <span className="trend-label">{Number(t.m.slice(5))}월</span>
              <span className={`trend-net tabular ${t.income - t.expense < 0 ? 'neg' : 'pos'}`}>
                {t.income || t.expense ? formatMan(t.income - t.expense) : '-'}
              </span>
            </div>
          ))}
        </div>
        <div className="trend-legend">
          <span>
            <i style={{ background: 'var(--pos)' }} /> 수입
          </span>
          <span>
            <i style={{ background: 'var(--accent)' }} /> 변동비
          </span>
          <span>
            <i style={{ background: 'var(--ink-muted)' }} /> 고정비
          </span>
        </div>
      </div>
    </div>
  );
}
