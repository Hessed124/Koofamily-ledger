import { FormEvent, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { supabase } from '../supabase';

export function Login() {
  const [email, setEmail] = useState(
    () => localStorage.getItem('lastEmail') ?? '',
  );
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<'email' | 'code'>('email');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendCode = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: {
          emailRedirectTo:
            window.location.origin + window.location.pathname,
          shouldCreateUser: true,
        },
      });
      if (error) throw error;
      localStorage.setItem('lastEmail', email.trim());
      setStage('code');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '오류가 발생했어요');
    } finally {
      setLoading(false);
    }
  };

  const verifyCode = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: code.trim(),
        type: 'email',
      });
      if (error) throw error;
      if (data.session) {
        await supabase.auth.setSession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '코드가 올바르지 않아요');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login">
      <div className="login-inner">
        <div className="login-brand">
          <div className="login-brand-mark">₩</div>
          <span className="login-brand-name">Gu Family Ledger</span>
        </div>

        {stage === 'email' ? (
          <>
            <h1 className="login-headline">
              우리 집 돈의
              <br />
              <em>흐름을 한눈에.</em>
            </h1>
            <p className="login-tagline">
              남편과 아내가 함께 보는 가계부.
              <br />
              어디서 들어와 어디로 나가는지, 실시간으로.
            </p>

            <div className="login-card">
              <form onSubmit={sendCode} className="form">
                <label>
                  이메일
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoFocus
                    placeholder="you@example.com"
                    inputMode="email"
                    autoComplete="email"
                  />
                </label>
                {error && <div className="error">{error}</div>}
                <button
                  type="submit"
                  className="btn primary block"
                  disabled={loading}
                >
                  {loading ? '보내는 중…' : '로그인 메일 받기 →'}
                </button>
              </form>
            </div>

            <p className="login-footer">Private · End-to-End on your devices</p>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                setStage('email');
                setCode('');
                setError(null);
              }}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--ink-muted)',
                fontSize: 13,
                fontFamily: 'var(--sans)',
                fontWeight: 500,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: 0,
                marginBottom: -8,
                width: 'fit-content',
              }}
            >
              <ArrowLeft size={14} />
              이메일 다시 입력
            </button>

            <h1 className="login-headline">
              <em>메일함</em>을<br />
              확인해 주세요.
            </h1>
            <p className="login-tagline">
              <strong style={{ color: 'var(--ink)' }}>{email}</strong>
              <br />
              위 주소로 로그인 메일을 보냈어요.
            </p>

            <div className="login-card">
              <ol className="guide-steps" style={{ margin: 0 }}>
                <li>
                  메일 제목 <b>Your sign-in link</b> (보낸 사람 Supabase)를 열어요.
                </li>
                <li>
                  본문의 <b>Log In</b> 링크를 누르면 이 가계부가 열리면서 바로 로그인돼요.
                </li>
                <li className="muted">메일이 안 보이면 스팸함도 확인해 주세요. 링크는 1시간 동안 쓸 수 있어요.</li>
              </ol>
            </div>

            <p className="muted small" style={{ margin: 0 }}>
              메일에 숫자 인증 코드가 적혀 있다면 아래에 입력해도 돼요.
            </p>

            <div className="login-card">
              <form onSubmit={verifyCode} className="form">
                <label>
                  인증 코드
                  <input
                    type="text"
                    value={code}
                    onChange={(e) =>
                      setCode(e.target.value.replace(/\D/g, '').slice(0, 10))
                    }
                    required
                    autoFocus
                    placeholder="00000000"
                    inputMode="numeric"
                    pattern="[0-9]{6,10}"
                    autoComplete="one-time-code"
                    maxLength={10}
                    style={{
                      fontSize: 24,
                      letterSpacing: 6,
                      textAlign: 'center',
                      fontFamily: 'var(--sans)',
                      fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  />
                </label>
                {error && <div className="error">{error}</div>}
                <button
                  type="submit"
                  className="btn primary block"
                  disabled={loading || code.length < 6}
                >
                  {loading ? '확인 중…' : '로그인'}
                </button>
              </form>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
