// 비밀번호가 걸린 엑셀(.xlsx) 파일을 브라우저에서 바로 푼다.
// Office "Agile Encryption"(ECMA-376, Excel 2010 이후 기본) 방식만 지원한다.
// 파일과 비밀번호는 기기 밖으로 나가지 않는다.
import * as XLSX from 'xlsx';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';

type HashFn = (b: Uint8Array) => Uint8Array;

const HASHES: Record<string, HashFn> = {
  SHA1: sha1,
  'SHA-1': sha1,
  SHA256: sha256,
  'SHA-256': sha256,
  SHA384: sha384,
  'SHA-384': sha384,
  SHA512: sha512,
  'SHA-512': sha512,
};

const BLOCK_KEY_ENCRYPTED_KEY = new Uint8Array([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]);

/** 파일 앞 8바이트가 OLE(CFB) 서명이면 암호화된 Office 파일 */
export function isEncryptedOffice(buf: ArrayBuffer): boolean {
  const b = new Uint8Array(buf, 0, 8);
  const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (!sig.every((v, i) => b[i] === v)) return false;
  try {
    const cfb = XLSX.CFB.read(new Uint8Array(buf), { type: 'array' });
    return !!XLSX.CFB.find(cfb, 'EncryptionInfo');
  } catch {
    return false;
  }
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function u32le(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

function b64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

/** 길이를 맞춘다: 길면 자르고 짧으면 pad 바이트로 채운다 */
function fit(b: Uint8Array, len: number, pad: number): Uint8Array {
  if (b.length >= len) return b.slice(0, len);
  const out = new Uint8Array(len).fill(pad);
  out.set(b);
  return out;
}

function toBuf(b: Uint8Array): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

/** 패딩 없는 AES-CBC 복호화 (WebCrypto 는 PKCS7 만 지원하므로 패딩 블록을 붙여서 푼다) */
async function aesCbcNoPad(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', toBuf(key), 'AES-CBC', false, ['encrypt', 'decrypt']);
  const last = data.slice(data.length - 16);
  // 다음 암호문 블록 = E(0x10*16 XOR last) — CBC 암호화의 첫 블록과 같다
  const padBlock = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-CBC', iv: toBuf(last) }, k, toBuf(new Uint8Array(16).fill(16))),
  ).slice(0, 16);
  const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: toBuf(iv) }, k, toBuf(concat(data, padBlock)));
  return new Uint8Array(plain);
}

export class WrongPasswordError extends Error {}

export async function decryptXlsx(buf: ArrayBuffer, password: string): Promise<ArrayBuffer> {
  const cfb = XLSX.CFB.read(new Uint8Array(buf), { type: 'array' });
  const infoEntry = XLSX.CFB.find(cfb, 'EncryptionInfo');
  const pkgEntry = XLSX.CFB.find(cfb, 'EncryptedPackage');
  if (!infoEntry || !pkgEntry) throw new Error('암호화된 엑셀 파일이 아니에요.');
  const info = new Uint8Array(infoEntry.content as ArrayLike<number> as Uint8Array);
  const pkg = new Uint8Array(pkgEntry.content as ArrayLike<number> as Uint8Array);

  const major = info[0] | (info[1] << 8);
  const minor = info[2] | (info[3] << 8);
  if (!(major === 4 && minor === 4)) {
    throw new Error('이 암호화 방식은 아직 지원하지 않아요. 엑셀에서 비밀번호를 풀고 다시 저장해 주세요.');
  }

  const xml = new TextDecoder().decode(info.slice(8));
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const keyData = doc.getElementsByTagName('keyData')[0];
  const encKey = [...doc.getElementsByTagName('*')].find((e) => e.localName === 'encryptedKey' && e.getAttribute('spinCount'));
  if (!keyData || !encKey) throw new Error('암호화 정보를 읽지 못했어요.');

  // 1) 비밀번호 → 키 (spinCount 만큼 반복 해시)
  const hashName = encKey.getAttribute('hashAlgorithm')!;
  const H = HASHES[hashName];
  if (!H) throw new Error(`지원하지 않는 해시: ${hashName}`);
  const spin = Number(encKey.getAttribute('spinCount'));
  const keyBytes = Number(encKey.getAttribute('keyBits')) / 8;
  const pwSalt = b64(encKey.getAttribute('saltValue')!);
  const pw = new Uint8Array(password.length * 2);
  for (let i = 0; i < password.length; i++) {
    const c = password.charCodeAt(i);
    pw[i * 2] = c & 0xff;
    pw[i * 2 + 1] = c >> 8;
  }
  let h = H(concat(pwSalt, pw));
  const iter = new Uint8Array(4 + h.length);
  const dv = new DataView(iter.buffer);
  for (let i = 0; i < spin; i++) {
    if (iter.length !== 4 + h.length) throw new Error('hash size');
    dv.setUint32(0, i, true);
    iter.set(h, 4);
    h = H(iter);
  }
  const derived = fit(H(concat(h, BLOCK_KEY_ENCRYPTED_KEY)), keyBytes, 0x36);

  // 2) 파일 키 꺼내기
  let secret: Uint8Array;
  try {
    secret = (await aesCbcNoPad(derived, pwSalt, b64(encKey.getAttribute('encryptedKeyValue')!))).slice(0, keyBytes);
  } catch {
    throw new WrongPasswordError('비밀번호가 맞지 않아요.');
  }

  // 3) 본문 복호화 (4096 바이트 단위)
  const dataSalt = b64(keyData.getAttribute('saltValue')!);
  const dataHash = HASHES[keyData.getAttribute('hashAlgorithm')!] ?? H;
  const blockSize = Number(keyData.getAttribute('blockSize') ?? 16);
  const size = Number(new DataView(pkg.buffer, pkg.byteOffset, 8).getBigUint64(0, true));
  const body = pkg.slice(8);
  const SEG = 4096;
  const parts: Uint8Array[] = [];
  for (let i = 0, off = 0; off < body.length; i++, off += SEG) {
    let seg: Uint8Array = body.slice(off, off + SEG);
    if (seg.length % 16) seg = fit(seg, Math.ceil(seg.length / 16) * 16, 0);
    const iv = fit(dataHash(concat(dataSalt, u32le(i))), blockSize, 0x36);
    try {
      parts.push(await aesCbcNoPad(secret, iv, seg));
    } catch {
      throw new WrongPasswordError('비밀번호가 맞지 않아요.');
    }
  }
  const out = concat(...parts).slice(0, size);
  // 풀린 결과는 zip(PK) 이어야 한다
  if (out[0] !== 0x50 || out[1] !== 0x4b) throw new WrongPasswordError('비밀번호가 맞지 않아요.');
  return toBuf(out);
}
