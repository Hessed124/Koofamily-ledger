// 결제 알림 문구 → 거래 정보.
// 뱅크샐러드 지출 알림, 카드사 승인 알림, 은행 입출금 알림을 최대한 넓게 받아들인다.
// 파싱이 틀려도 원문(raw)이 저장되므로 앱에서 고칠 수 있다.

import { looksLikeLoanPayment, specialTransfer } from './categories.ts';

export interface ParsedNotification {
  kind: 'expense' | 'income' | 'transfer' | 'repayment';
  /** 카드대금·선불충전처럼 지출로 보이지만 돈이 옮겨가는 이체 */
  transferType?: 'card_bill' | 'prepaid';
  /** 할부 개월 수 (일시불 1) */
  installmentMonths?: number;
  amount: number;
  merchant: string;
  method?: string;
  occurredAt: Date;
  cancel: boolean;
}

const CARD_NAMES =
  /(신한|삼성|KB국민|국민|현대|롯데|하나|우리|BC|비씨|NH농협|농협|씨티|카카오뱅크|카카오페이|토스|케이뱅크|IBK기업|기업|SC제일|수협|광주|전북|경남|부산|대구|우체국|새마을|신협)\s*(카드|체크|은행|뱅크|페이)?/;

export function parseNotification(
  title: string,
  text: string,
  postedAt: Date = new Date(),
): ParsedNotification | null {
  const full = `${title ?? ''}\n${text ?? ''}`.replace(/\r/g, '');

  // 금액: "12,000원" / "12000 원" / "₩12,000"
  const amountMatch =
    full.match(/([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)\s*원/) ?? full.match(/₩\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)/);
  if (!amountMatch) return null;
  const amount = Number(amountMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0) return null;

  // 광고·안내 알림 거르기
  if (/(혜택|이벤트|광고|할인쿠폰|청구\s*예정|결제\s*예정|명세서|포인트\s*적립)/.test(full) && !/승인|결제|지출|사용/.test(full)) {
    return null;
  }

  const cancel = /취소/.test(full);
  let kind: ParsedNotification['kind'] = 'expense';
  if (/입금|급여|월급|환급|받았|수입/.test(full) && !/승인|결제|사용/.test(full)) kind = 'income';
  else if (/출금|이체|송금|보냈/.test(full) && !/승인|결제|사용/.test(full)) kind = 'transfer';
  const transferType = cancel ? null : specialTransfer(full);
  if (transferType) kind = 'transfer';
  else if (!cancel && looksLikeLoanPayment(full)) kind = 'repayment';

  // 할부: "할부 3개월" / "03개월" / "(3)" , 일시불
  const inst = full.match(/할부\s*\(?\s*0?(\d{1,2})\s*\)?\s*개?월?|0?(\d{1,2})\s*개월\s*할부/);
  const installmentMonths = inst ? Number(inst[1] ?? inst[2]) || undefined : /일시불/.test(full) ? 1 : undefined;

  // 결제수단
  const methodMatch = full.match(CARD_NAMES);
  const method = methodMatch ? methodMatch[0].replace(/\s+/g, '') : undefined;

  // 날짜/시간: "12/12 14:03" 또는 "12.12 14:03" 또는 "14:03"
  let occurredAt = postedAt;
  const dt = full.match(/(\d{1,2})[/.](\d{1,2})\s+(\d{1,2}):(\d{2})/);
  if (dt) {
    const [, mo, d, h, mi] = dt.map(Number);
    const nowKst = new Date(postedAt.getTime() + 9 * 3600_000);
    let year = nowKst.getUTCFullYear();
    // 1월에 받은 12월 알림
    if (mo > nowKst.getUTCMonth() + 1) year -= 1;
    occurredAt = kst(year, mo, d, h, mi);
  }

  return {
    kind,
    transferType: transferType ?? undefined,
    installmentMonths,
    amount,
    merchant: extractMerchant(full, amountMatch[0], dt?.[0]),
    method,
    occurredAt,
    cancel,
  };
}

/** 한국 시간 기준 Date 생성 (Edge Function 은 UTC 로 돈다) */
function kst(y: number, mo: number, d: number, h: number, mi: number): Date {
  return new Date(Date.UTC(y, mo - 1, d, h - 9, mi));
}

function extractMerchant(full: string, amountText: string, dateText?: string): string {
  // 1) 뱅크샐러드식 "OOO에서 12,000원" / "OOO 12,000원 결제"
  const at = full.match(/([^\n]+?)에서\s*[0-9,]+\s*원/);
  if (at) return clean(at[1]);

  // 2) 카드사식: 날짜·시간 바로 뒤 토큰이 가맹점
  if (dateText) {
    const after = full.split(dateText)[1] ?? '';
    const cand = after.split('\n').map((s) => s.trim()).filter(Boolean)[0];
    if (cand) {
      const c = clean(cand.replace(/누적.*$/, '').replace(/잔액.*$/, ''));
      if (c) return c;
    }
  }

  // 3) 남은 줄 중에서 잡음을 지우고 가장 그럴듯한 것
  const lines = full
    .replace(amountText, '\n')
    .split(/\n+/)
    .map((l) => clean(l))
    .filter((l) => l.length >= 2);
  return lines.sort((a, b) => b.length - a.length)[0] ?? '';
}

function clean(s: string): string {
  return s
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(주\)|㈜|주식회사/g, ' ')
    .replace(CARD_NAMES, ' ')
    .replace(/[0-9]{1,4}\*+[0-9*]*/g, ' ') // 카드번호 마스킹
    .replace(/[가-힣A-Za-z]\*[가-힣A-Za-z*]+님?/g, ' ') // 홍*동님
    .replace(/(승인|결제|사용|취소|일시불|할부\s*\d*개?월?|체크|신용|누적[^\n]*|잔액[^\n]*|지출|알림|완료|입금|출금)/g, ' ')
    .replace(/[0-9,]+\s*원/g, ' ')
    .replace(/\d{1,2}[/.]\d{1,2}/g, ' ')
    .replace(/\d{1,2}:\d{2}/g, ' ')
    .replace(/[()\-:|·•💳]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 같은 결제가 여러 번 들어오는 것을 막는 키 (분 단위) */
export function dedupeKey(ownerId: string, p: { amount: number; occurredAt: Date; merchant: string; kind: string }): string {
  const minute = Math.floor(p.occurredAt.getTime() / 60000);
  return `${ownerId}:${p.kind}:${p.amount}:${minute}:${p.merchant.replace(/\s+/g, '')}`;
}
