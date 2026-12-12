import { ChevronLeft, ChevronRight } from 'lucide-react';
import { MonthKey, monthKey, monthLabel, shiftMonth } from '../utils';

export interface ScreenProps {
  month: MonthKey;
  setMonth: (m: MonthKey) => void;
  goto: (t: import('../App').Tab) => void;
  /** 더보기 안의 화면 열기 */
  openMore?: (s: import('./More').MoreScreen) => void;
}

export function MonthNav({ month, setMonth }: Pick<ScreenProps, 'month' | 'setMonth'>) {
  const isNow = month === monthKey();
  return (
    <div className="dash-monthnav">
      <span className="eyebrow">{monthLabel(month)}</span>
      <div className="dash-monthnav-arrows">
        <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="이전 달">
          <ChevronLeft size={18} />
        </button>
        <button onClick={() => setMonth(shiftMonth(month, 1))} aria-label="다음 달" disabled={isNow}>
          <ChevronRight size={18} />
        </button>
      </div>
    </div>
  );
}
