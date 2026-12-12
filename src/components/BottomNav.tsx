import { Home, List, Waves, Sparkles, Landmark, Settings as SettingsIcon } from 'lucide-react';
import { Tab } from '../App';

const TABS: { value: Tab; label: string; Icon: typeof Home }[] = [
  { value: 'dashboard', label: '홈', Icon: Home },
  { value: 'transactions', label: '내역', Icon: List },
  { value: 'flow', label: '흐름', Icon: Waves },
  { value: 'feedback', label: '피드백', Icon: Sparkles },
  { value: 'loans', label: '대출', Icon: Landmark },
  { value: 'settings', label: '설정', Icon: SettingsIcon },
];

interface Props {
  tab: Tab;
  onChange: (t: Tab) => void;
}

export function BottomNav({ tab, onChange }: Props) {
  return (
    <nav className="bottom-nav">
      {TABS.map((t) => {
        const Icon = t.Icon;
        return (
          <button key={t.value} className={tab === t.value ? 'active' : ''} onClick={() => onChange(t.value)}>
            <Icon size={22} strokeWidth={tab === t.value ? 2.4 : 2} />
            <span>{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
