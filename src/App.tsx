import { useState } from 'react';
import { Session } from '@supabase/supabase-js';
import { AuthGate } from './components/AuthGate';
import { Header } from './components/Header';
import { BottomNav } from './components/BottomNav';
import { Dashboard } from './components/Dashboard';
import { Transactions } from './components/Transactions';
import { Flow } from './components/Flow';
import { Feedback } from './components/Feedback';
import { More, MoreScreen } from './components/More';
import { Loans } from './components/Loans';
import { Setup } from './components/Setup';
import { LedgerContext, LedgerState, useLedgerLoader } from './data';
import { demoLedger } from './demo';
import { monthKey } from './utils';

export type Tab = 'dashboard' | 'transactions' | 'flow' | 'feedback' | 'loans' | 'more';

function MainApp({ session }: { session: Session }) {
  const ledger = useLedgerLoader(session.user.id);
  return <Shell session={session} ledger={ledger} />;
}

function Shell({ session, ledger }: { session: Session; ledger: LedgerState }) {
  const [tab, setTab] = useState<Tab>('dashboard');
  const [month, setMonth] = useState(monthKey());
  const [moreScreen, setMoreScreen] = useState<MoreScreen | null>(null);
  const [tag, setTag] = useState<string | null>(null);

  if (!ledger.loaded) {
    return (
      <div className="login">
        <div className="muted">불러오는 중…</div>
      </div>
    );
  }

  if (!ledger.household) {
    return <Setup session={session} onDone={ledger.reload} />;
  }

  const openMore = (sc: MoreScreen) => {
    setMoreScreen(sc);
    setTab('more');
  };
  const goto = (t: Tab) => {
    if (t === 'more') setMoreScreen(null);
    if (t === 'transactions') setTag(null);
    setTab(t);
  };
  const props = { month, setMonth, goto, openMore };

  return (
    <LedgerContext.Provider value={ledger}>
      <div className="app">
        <Header session={session} status={ledger.status} />
        <main className="main">
          {tab === 'dashboard' && <Dashboard {...props} />}
          {tab === 'transactions' && <Transactions key={tag ?? ''} {...props} initialTag={tag ?? undefined} />}
          {tab === 'flow' && <Flow {...props} />}
          {tab === 'feedback' && <Feedback {...props} />}
          {tab === 'loans' && <Loans />}
          {tab === 'more' && (
            <More
              screen={moreScreen}
              setScreen={setMoreScreen}
              openTag={(g) => {
                setTag(g);
                setTab('transactions');
              }}
            />
          )}
        </main>
        <BottomNav tab={tab} onChange={goto} />
      </div>
    </LedgerContext.Provider>
  );
}

// 개발 서버에서만: http://localhost:5173/?demo → 가짜 데이터로 화면 확인
const DEMO = import.meta.env.DEV && new URLSearchParams(location.search).has('demo');

function DemoApp() {
  const [ledger] = useState(demoLedger);
  const session = { user: { id: ledger.userId, email: 'demo@example.com' } } as Session;
  return <Shell session={session} ledger={ledger} />;
}

export function App() {
  if (DEMO) return <DemoApp />;
  return <AuthGate>{(session) => <MainApp session={session} />}</AuthGate>;
}
