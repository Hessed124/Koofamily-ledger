// 시장 기준금리 수집 → base_rates 테이블
//   - COFIX (신규취급액 / 잔액 / 신잔액): 은행연합회 공시 페이지 (매월 15일경 15시 공시)
//   - CD 91일물: 한국은행 ECOS (영업일마다)
// 하루 두 번 pg_cron 이 호출한다 (마이그레이션 20261212000003). 앱의 "지금 새로고침" 도 이 함수를 부른다.
//
//   POST /functions/v1/rates-sync            → 최근 값만 갱신
//   POST /functions/v1/rates-sync?from=2019  → 2019년부터 COFIX 과거 기록 채우기
//
// ECOS_API_KEY 시크릿이 있으면 CD 과거 기록도 채운다. 없으면 공개 sample 키로 최근 10영업일만 받는다.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
};

interface Row {
  index_code: string;
  effective_date: string;
  ref_period: string | null;
  rate: number;
  source: string;
}

async function fetchCofixYear(year: number): Promise<Row[]> {
  const res = await fetch(`https://portal.kfb.or.kr/fingoods/cofix.php?BasicYear=${year}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (household-ledger rates-sync)' },
  });
  if (!res.ok) throw new Error(`KFB ${res.status}`);
  // 숫자·날짜만 쓰므로 인코딩(EUC-KR)은 상관없다
  const html = new TextDecoder('latin1').decode(await res.arrayBuffer());
  const start = html.indexOf('<table');
  const end = html.indexOf('</table>', start);
  const text = html.slice(start, end).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const out: Row[] = [];
  const re = /(\d{4})\/(\d{2})\/(\d{2})\s+(\d{4}\/\d{2})\s+(\d+\.\d+)\s+(\d+\.\d+)(?:\s+(\d+\.\d+))?/g;
  for (const m of text.matchAll(re)) {
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    const src = 'portal.kfb.or.kr';
    out.push({ index_code: 'cofix_new', effective_date: date, ref_period: m[4], rate: Number(m[5]), source: src });
    out.push({ index_code: 'cofix_balance', effective_date: date, ref_period: m[4], rate: Number(m[6]), source: src });
    if (m[7]) out.push({ index_code: 'cofix_new_balance', effective_date: date, ref_period: m[4], rate: Number(m[7]), source: src });
  }
  return out;
}

function ymd(d: Date) {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

async function fetchCd91(fromYear?: number): Promise<Row[]> {
  const key = Deno.env.get('ECOS_API_KEY');
  const now = new Date(Date.now() + 9 * 3600_000);
  const from = fromYear && key ? new Date(Date.UTC(fromYear, 0, 1)) : new Date(now.getTime() - 13 * 86400_000);
  const rows: Row[] = [];
  const pageSize = key ? 1000 : 10;
  // sample 키는 최대 10건 → 최근 것부터 받도록 끝에서 10건 범위를 계산할 수 없으니 기간을 짧게 잡는다
  for (let p = 1; p <= (key ? 20 : 1); p++) {
    const s = (p - 1) * pageSize + 1;
    const url = `https://ecos.bok.or.kr/api/StatisticSearch/${key ?? 'sample'}/json/kr/${s}/${s + pageSize - 1}/817Y002/D/${ymd(from)}/${ymd(now)}/010502000`;
    const j = await (await fetch(url)).json();
    const list = j?.StatisticSearch?.row ?? [];
    for (const r of list) {
      const t = String(r.TIME);
      rows.push({
        index_code: 'cd91',
        effective_date: `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`,
        ref_period: null,
        rate: Number(r.DATA_VALUE),
        source: 'ecos.bok.or.kr',
      });
    }
    if (list.length < pageSize) break;
  }
  return rows;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const url = new URL(req.url);
  const fromYear = Number(url.searchParams.get('from')) || undefined;
  const nowYear = new Date(Date.now() + 9 * 3600_000).getUTCFullYear();

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  const result: Record<string, unknown> = {};
  const all: Row[] = [];

  try {
    const years = fromYear ? Array.from({ length: nowYear - fromYear + 1 }, (_, i) => fromYear + i) : [nowYear, nowYear - 1];
    for (const y of years) all.push(...(await fetchCofixYear(y)));
    result.cofix = all.length;
  } catch (e) {
    result.cofixError = String(e);
  }
  try {
    const cd = await fetchCd91(fromYear);
    all.push(...cd);
    result.cd91 = cd.length;
  } catch (e) {
    result.cd91Error = String(e);
  }

  if (all.length) {
    const { error } = await admin.from('base_rates').upsert(
      all.map((r) => ({ ...r, fetched_at: new Date().toISOString() })),
      { onConflict: 'index_code,effective_date' },
    );
    if (error) result.dbError = error.message;
  }

  const { data: latest } = await admin
    .from('base_rates')
    .select('index_code, effective_date, rate')
    .order('effective_date', { ascending: false })
    .limit(8);
  result.latest = latest;

  return new Response(JSON.stringify(result), {
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
  });
});
