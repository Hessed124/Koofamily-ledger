// 뱅크샐러드 "엑셀 내보내기" 파일 → 거래 목록.
// 시트 이름·열 순서가 바뀌어도 동작하도록 머리글(날짜/금액/내용 …)로 열을 찾는다.
import * as XLSX from 'xlsx';
import {
  TRANSFER_LABEL,
  categorize,
  categorizeIncome,
  groupOf,
  hasCategory,
  looksLikeLoanPayment,
  specialTransfer,
} from '../../supabase/functions/_shared/categories.ts';
import { Card, Kind, Transaction } from '../types';
import { cardForMethod } from './cards';
import { decryptXlsx, isEncryptedOffice } from './decryptXlsx';

/** 비밀번호가 필요한 파일 */
export class NeedPasswordError extends Error {}

export interface ImportRow {
  occurred_at: string;
  kind: Kind;
  amount: number;
  merchant: string;
  major: string;
  minor: string | null;
  method: string | null;
  memo: string | null;
  fixed: boolean;
  dedupe_key: string;
  bs_category: string | null;
  bs_minor: string | null;
  card_id: string | null;
  private: boolean;
  installment_months: number | null;
  /** 이미 있는 내역(알림으로 들어온 것 포함)과 겹치는지 */
  duplicate: boolean;
  /** 자동으로 넣은 반복 거래를 이 줄의 금액으로 바꾼다 */
  replaceId?: string;
  /** 상대의 용돈 카드 내역: 숨김으로만 넣을 수 있어 본인이 가져와야 함 */
  blocked?: boolean;
}

export interface MerchantRule {
  major: string;
  minor: string | null;
  fixed: boolean;
  kind?: string | null;
}

export interface ImportContext {
  ownerId: string;
  myId: string;
  existing: Transaction[];
  rules: Map<string, MerchantRule>;
  /** 뱅크샐러드 분류 → 우리 분류. 열쇠는 bsMapKey(대분류, 소분류) — 소분류 '' 는 대분류 전체 */
  categoryMaps: Map<string, { major: string; minor: string | null }>;
  cards: Card[];
}

export const bsMapKey = (major: string, minor: string | null | undefined) => `${major}\u0001${minor ?? ''}`;

const HEADERS = {
  date: ['날짜', '거래일', '일자', '거래일시'],
  time: ['시간', '거래시간'],
  type: ['타입', '구분', '유형'],
  major: ['대분류', '카테고리'],
  minor: ['소분류'],
  content: ['내용', '거래처', '가맹점', '사용처', '적요'],
  amount: ['금액', '거래금액'],
  method: ['결제수단', '자산', '계좌', '카드'],
  memo: ['메모'],
  installment: ['할부', '할부개월', '할부기간'],
};

function findCol(header: string[], names: string[]): number {
  return header.findIndex((h) => names.some((n) => h.replace(/\s/g, '') === n));
}

function toDate(dateCell: unknown, timeCell: unknown): Date | null {
  let d: Date | null = null;
  if (dateCell instanceof Date) d = new Date(dateCell);
  else if (typeof dateCell === 'number') {
    const p = XLSX.SSF.parse_date_code(dateCell);
    d = new Date(p.y, p.m - 1, p.d, p.H, p.M, Math.floor(p.S));
  } else if (typeof dateCell === 'string') {
    const m = dateCell.match(/(\d{4})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})(?:\D+(\d{1,2}):(\d{2}))?/);
    if (m) d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
  }
  if (!d || isNaN(d.getTime())) return null;

  if (timeCell instanceof Date) {
    d.setHours(timeCell.getHours(), timeCell.getMinutes(), timeCell.getSeconds());
  } else if (typeof timeCell === 'number') {
    const secs = Math.round((timeCell % 1) * 86400);
    d.setHours(Math.floor(secs / 3600), Math.floor((secs % 3600) / 60), secs % 60);
  } else if (typeof timeCell === 'string') {
    const t = timeCell.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (t) d.setHours(+t[1], +t[2], t[3] ? +t[3] : 0);
  }
  return d;
}

export async function parseBanksaladFile(
  file: File,
  ctx: ImportContext,
  password?: string,
): Promise<ImportRow[]> {
  const { ownerId, existing, rules, categoryMaps, cards } = ctx;
  let buf = await file.arrayBuffer();
  if (isEncryptedOffice(buf)) {
    if (!password) throw new NeedPasswordError('비밀번호가 걸린 파일이에요.');
    buf = await decryptXlsx(buf, password);
  }
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });

  // 머리글에 날짜와 금액이 있는 시트·행을 찾는다 (뱅크샐러드는 "가계부 내역" 시트)
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: '' });
    const hi = rows.findIndex(
      (r) => findCol(r.map(String), HEADERS.date) >= 0 && findCol(r.map(String), HEADERS.amount) >= 0,
    );
    if (hi < 0) continue;
    const header = rows[hi].map(String);
    const col = Object.fromEntries(Object.entries(HEADERS).map(([k, v]) => [k, findCol(header, v)])) as Record<
      keyof typeof HEADERS,
      number
    >;

    const out: ImportRow[] = [];
    for (const r of rows.slice(hi + 1)) {
      const date = toDate(r[col.date], col.time >= 0 ? r[col.time] : undefined);
      const rawAmount = Number(String(r[col.amount]).replace(/[^0-9.-]/g, ''));
      if (!date || !rawAmount) continue;

      const type = col.type >= 0 ? String(r[col.type]) : '';
      let kind: Kind = /이체/.test(type) ? 'transfer' : /수입/.test(type) || (!type && rawAmount > 0) ? 'income' : 'expense';
      const amount = Math.abs(Math.round(rawAmount));
      const merchant = col.content >= 0 ? String(r[col.content]).trim() : '';
      const bsMajor = col.major >= 0 ? String(r[col.major]).trim() : '';
      const bsMinor = col.minor >= 0 ? String(r[col.minor]).trim() : '';
      const bsCategory = bsMajor || null;
      const bsSub = bsMinor && bsMinor !== '미분류' ? bsMinor : null;
      const method = col.method >= 0 ? String(r[col.method]).trim() || null : null;
      const text = `${merchant} ${bsMajor} ${bsMinor}`;

      // 카드대금·선불충전은 이체, 대출 원리금은 상환
      const tt = kind === 'income' ? null : specialTransfer(`${text} 출금`);
      if (tt) kind = 'transfer';
      else if (kind !== 'income' && (/^대출/.test(bsMajor) || looksLikeLoanPayment(`${text} 출금`))) kind = 'repayment';

      const rule = rules.get(merchant);
      if (rule?.kind && !tt && kind !== 'repayment') kind = rule.kind as Kind;

      let major = '미분류';
      let minor: string | null = null;
      let fixed = false;
      // 뱅크샐러드 분류를 그대로 따른다 (가족이 이름을 바꾸거나 지운 분류는 연결표대로)
      const fromBanksalad = (k: 'expense' | 'income'): { major: string; minor: string | null } | null => {
        if (!bsCategory || bsCategory === '미분류' || (k === 'income' && bsCategory === '기타수입')) return null;
        const exact = categoryMaps.get(bsMapKey(bsCategory, bsSub));
        if (exact && hasCategory(exact.major, k)) return exact;
        const whole = categoryMaps.get(bsMapKey(bsCategory, ''));
        if (whole && hasCategory(whole.major, k)) return { major: whole.major, minor: whole.minor ?? (whole.major === bsCategory ? bsSub : null) };
        return { major: bsCategory, minor: bsSub };
      };
      if (kind === 'expense') {
        const bs = fromBanksalad('expense');
        const kwFirst = categorize(merchant);
        if (rule && (!rule.kind || rule.kind === 'expense')) {
          ({ major, minor, fixed } = rule);
        } else if (kwFirst.strong) {
          major = kwFirst.major;
          minor = kwFirst.minor ?? null;
          fixed = kwFirst.fixed;
        } else if (bs && bs.major !== '미분류') {
          ({ major, minor } = bs);
          fixed = !!groupOf(major).fixed && hasCategory(major);
        } else {
          const kw = categorize(merchant);
          major = kw.major;
          minor = kw.minor ?? null;
          fixed = kw.fixed;
        }
      } else if (kind === 'income') {
        const bs = fromBanksalad('income');
        if (rule?.kind === 'income') {
          major = rule.major;
          minor = rule.minor;
        } else if (bs) {
          ({ major, minor } = bs);
        } else {
          major = categorizeIncome(text);
        }
      } else if (kind === 'repayment') {
        major = '대출상환';
        fixed = true;
      } else {
        major = tt ? TRANSFER_LABEL[tt] : '이체';
      }

      const card = kind === 'expense' ? cardForMethod(cards, method, ownerId) : undefined;
      const isPrivate = !!card?.allowance_card;
      const instRaw = col.installment >= 0 ? String(r[col.installment]) : '';
      const inst = Number(instRaw.replace(/[^0-9]/g, ''));

      const iso = date.toISOString();
      const t = date.getTime();
      const duplicate = existing.some(
        (e) =>
          e.owner_user_id === ownerId &&
          e.amount === amount &&
          (e.kind === kind || (e.kind === 'expense' && kind === 'repayment')) &&
          Math.abs(new Date(e.occurred_at).getTime() - t) <= 10 * 60_000,
      );
      // 반복 거래로 미리 들어간 자동이체: 앞뒤 3일 안 같은 금액이거나 같은 이름이면 같은 거래
      const rec = duplicate
        ? undefined
        : existing.find(
            (e) =>
              e.recurring_id &&
              e.kind === kind &&
              Math.abs(new Date(e.occurred_at).getTime() - t) <= 3 * 86400_000 &&
              (e.amount === amount || (merchant && e.merchant.replace(/\s+/g, '') === merchant.replace(/\s+/g, ''))),
          );

      out.push({
        occurred_at: iso,
        kind,
        amount,
        merchant,
        major,
        minor,
        method,
        memo: col.memo >= 0 ? String(r[col.memo]).trim() || null : null,
        fixed,
        dedupe_key: `bs:${ownerId}:${iso}:${kind}:${amount}:${merchant.replace(/\s+/g, '')}`,
        bs_category: bsCategory,
        bs_minor: bsSub,
        card_id: card?.id ?? null,
        private: isPrivate,
        installment_months: kind === 'expense' && inst > 1 ? inst : null,
        duplicate: duplicate || (!!rec && rec.amount === amount),
        replaceId: rec && rec.amount !== amount ? rec.id : undefined,
        blocked: isPrivate && ownerId !== ctx.myId,
      });
    }
    // 같은 분·같은 금액·같은 가게가 한 파일에 두 번 있으면(진짜 두 번 결제) 둘째부터 번호를 붙인다.
    // 같은 파일을 다시 가져와도 번호가 같아서 중복으로 걸러진다.
    const seenKey = new Map<string, number>();
    for (const row of out) {
      const n = (seenKey.get(row.dedupe_key) ?? 0) + 1;
      seenKey.set(row.dedupe_key, n);
      if (n > 1) row.dedupe_key += `#${n}`;
    }
    return out;
  }
  throw new Error('뱅크샐러드 가계부 내역 시트를 찾지 못했어요. (날짜·금액 열이 있는 시트가 필요해요)');
}
