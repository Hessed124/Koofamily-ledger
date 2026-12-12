import { ArrowLeft, Briefcase, CalendarCheck, CalendarRange, ChevronRight, CreditCard, Download, FolderTree, Repeat, Settings as SettingsIcon, Tag, Wallet } from 'lucide-react';
import { useLedger } from '../data';
import { formatMan, monthKey, txMonth } from '../utils';
import { Allowance, ALLOWANCE_MAJOR } from './Allowance';
import { Business } from './Business';
import { Cards } from './Cards';
import { Recurring } from './Recurring';
import { MonthReview, YearReview } from './Review';
import { Settings } from './Settings';
import { ExportExcel, Tags } from './Tools';
import { Categories } from './Categories';

export type MoreScreen = 'allowance' | 'business' | 'cards' | 'review' | 'year' | 'recurring' | 'tags' | 'export' | 'catmap' | 'settings';

const ITEMS: { key: MoreScreen; label: string; desc: string; Icon: typeof Wallet }[] = [
  { key: 'review', label: '지난달 정리', desc: '한 달 결과와 다음 달에 줄일 것', Icon: CalendarCheck },
  { key: 'cards', label: '카드·할부', desc: '다가오는 카드값, 남은 할부, 실적, 연말정산 25%', Icon: CreditCard },
  { key: 'allowance', label: '내 용돈', desc: '나만 보는 용돈 내역과 남은 용돈', Icon: Wallet },
  { key: 'business', label: '사업', desc: '매출·사업지출·순이익, 가정에는 순이익만', Icon: Briefcase },
  { key: 'recurring', label: '반복 거래', desc: '알림 없는 자동이체를 매달 자동으로', Icon: Repeat },
  { key: 'tags', label: '태그 모아보기', desc: '여행·행사별로 묶어 보기', Icon: Tag },
  { key: 'year', label: '1년 결산', desc: '한 해 수입·지출·대출·사업 정리', Icon: CalendarRange },
  { key: 'catmap', label: '분류 관리', desc: '대분류·소분류 추가, 이름 바꾸기, 삭제', Icon: FolderTree },
  { key: 'export', label: '엑셀로 내보내기', desc: '백업, 세금 신고용', Icon: Download },
  { key: 'settings', label: '설정', desc: '가족·알림 연동·예산', Icon: SettingsIcon },
];

export function More({
  screen,
  setScreen,
  openTag,
}: {
  screen: MoreScreen | null;
  setScreen: (s: MoreScreen | null) => void;
  openTag: (tag: string) => void;
}) {
  const { privateTx, transactions, userId, cards } = useLedger();

  if (screen) {
    return (
      <div className="screen">
        <button className="link-btn back-btn" onClick={() => setScreen(null)}>
          <ArrowLeft size={16} /> 더보기
        </button>
        {screen === 'allowance' && <Allowance />}
        {screen === 'business' && <Business />}
        {screen === 'cards' && <Cards />}
        {screen === 'review' && <MonthReview />}
        {screen === 'year' && <YearReview />}
        {screen === 'recurring' && <Recurring />}
        {screen === 'tags' && <Tags onOpenTag={openTag} />}
        {screen === 'export' && <ExportExcel />}
        {screen === 'catmap' && <Categories />}
        {screen === 'settings' && <Settings />}
      </div>
    );
  }

  // 메뉴에 작은 숫자 힌트
  const m = monthKey();
  const given = transactions
    .filter((t) => t.kind === 'expense' && t.major === ALLOWANCE_MAJOR && t.owner_user_id === userId && txMonth(t.occurred_at) === m)
    .reduce((a, t) => a + t.amount, 0);
  const spent = privateTx.filter((t) => txMonth(t.occurred_at) === m).reduce((a, t) => a + (t.kind === 'refund' ? -t.amount : t.amount), 0);
  const hint: Partial<Record<MoreScreen, string>> = {
    allowance: given || spent ? `남은 ${formatMan(given - spent)}` : undefined,
    cards: cards.length ? `${cards.length}장` : undefined,
  };

  return (
    <div className="screen">
      <div className="screen-header">
        <h1 className="serif">더보기</h1>
      </div>
      <div className="list">
        {ITEMS.map(({ key, label, desc, Icon }) => (
          <button key={key} className="list-item more-item" onClick={() => setScreen(key)}>
            <span className="cat-dot" style={{ background: 'var(--bg-elevated)', color: 'var(--ink)' }}>
              <Icon size={16} />
            </span>
            <div className="item-main">
              <div className="item-title">{label}</div>
              <div className="item-meta">{desc}</div>
            </div>
            {hint[key] && <span className="muted small" style={{ margin: 0 }}>{hint[key]}</span>}
            <ChevronRight size={16} className="muted" />
          </button>
        ))}
      </div>
    </div>
  );
}
