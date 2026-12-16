/**
 * Zero-dependency WebCrypto + Fast Jacobian BigInt secp256k1 BIP-340 Schnorr cryptography
 * for NIP-01 Nostr and Epmark's signed episode hash-chain (~2ms per sign/verify).
 */

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;

const encoder = new TextEncoder();

export function utf8ToBytes(str) {
  return encoder.encode(str);
}

export function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new Error("Invalid hex string");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function concatBytes(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

export async function sha256Bytes(data) {
  const input = typeof data === "string" ? utf8ToBytes(data) : data;
  const buf = await globalThis.crypto.subtle.digest("SHA-256", input);
  return new Uint8Array(buf);
}

export async function sha256Hex(data) {
  return bytesToHex(await sha256Bytes(data));
}

function mod(a, m = P) {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function powMod(base, exp, m = P) {
  let res = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) res = (res * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return res;
}

function invMod(a, m = P) {
  if (a === 0n) throw new Error("Division by zero in modular inverse");
  return powMod(a, m - 2n, m);
}

// Fast Jacobian projective coordinates [X, Y, Z] on secp256k1 (a = 0)
const JAC_ZERO = [0n, 1n, 0n];

function jacDouble(pt) {
  const [X1, Y1, Z1] = pt;
  if (Z1 === 0n || Y1 === 0n) return JAC_ZERO;
  const Y1_2 = mod(Y1 * Y1);
  const S = mod(4n * X1 * Y1_2);
  const M = mod(3n * X1 * X1);
  const X3 = mod(M * M - 2n * S);
  const Y3 = mod(M * (S - X3) - 8n * mod(Y1_2 * Y1_2));
  const Z3 = mod(2n * Y1 * Z1);
  return [X3, Y3, Z3];
}

function jacAdd(p1, p2) {
  const [X1, Y1, Z1] = p1;
  const [X2, Y2, Z2] = p2;
  if (Z1 === 0n) return p2;
  if (Z2 === 0n) return p1;

  const Z1Z1 = mod(Z1 * Z1);
  const Z2Z2 = mod(Z2 * Z2);
  const U1 = mod(X1 * Z2Z2);
  const U2 = mod(X2 * Z1Z1);
  const S1 = mod(Y1 * mod(Z2 * Z2Z2));
  const S2 = mod(Y2 * mod(Z1 * Z1Z1));

  if (U1 === U2) {
    if (S1 !== S2) return JAC_ZERO;
    return jacDouble(p1);
  }

  const H = mod(U2 - U1);
  const R = mod(S2 - S1);
  const HH = mod(H * H);
  const HHH = mod(H * HH);
  const U1HH = mod(U1 * HH);

  const X3 = mod(R * R - HHH - 2n * U1HH);
  const Y3 = mod(R * (U1HH - X3) - S1 * HHH);
  const Z3 = mod(H * mod(Z1 * Z2));
  return [X3, Y3, Z3];
}

function jacToAffine(pt) {
  const [X, Y, Z] = pt;
  if (Z === 0n) return null;
  const zInv = invMod(Z);
  const zInv2 = mod(zInv * zInv);
  const zInv3 = mod(zInv2 * zInv);
  return [mod(X * zInv2), mod(Y * zInv3)];
}

function pointMulJac(scalar, affinePt = [GX, GY]) {
  let k = scalar;
  let res = JAC_ZERO;
  let add = [affinePt[0], affinePt[1], 1n];
  while (k > 0n) {
    if (k & 1n) res = jacAdd(res, add);
    add = jacDouble(add);
    k >>= 1n;
  }
  return res;
}

function pointMul(scalar, affinePt = [GX, GY]) {
  return jacToAffine(pointMulJac(scalar, affinePt));
}

function pointAdd(p1, p2) {
  if (!p1) return p2;
  if (!p2) return p1;
  return jacToAffine(jacAdd([p1[0], p1[1], 1n], [p2[0], p2[1], 1n]));
}

function liftX(x) {
  if (x <= 0n || x >= P) return null;
  const c = mod(powMod(x, 3n, P) + 7n, P);
  const y = powMod(c, (P + 1n) / 4n, P);
  if (mod(y * y, P) !== c) return null;
  return (y & 1n) === 0n ? [x, y] : [x, P - y];
}

function numTo32Bytes(n) {
  return hexToBytes(n.toString(16).padStart(64, "0"));
}

function bytesToBigInt(bytes) {
  return BigInt(`0x${bytesToHex(bytes)}`);
}

const tagHashCache = new Map();

async function taggedHash(tag, ...msgs) {
  let th = tagHashCache.get(tag);
  if (!th) {
    th = await sha256Bytes(tag);
    tagHashCache.set(tag, th);
  }
  return sha256Bytes(concatBytes(th, th, ...msgs));
}

export function isValidPrivKey(privHex) {
  if (typeof privHex !== "string" || !/^[0-9a-f]{64}$/i.test(privHex)) return false;
  const d = BigInt(`0x${privHex}`);
  return d >= 1n && d < N;
}

export function getPublicKey(privHex) {
  if (!isValidPrivKey(privHex)) throw new Error("Invalid secp256k1 private key");
  const d = BigInt(`0x${privHex}`);
  const pt = pointMul(d);
  return bytesToHex(numTo32Bytes(pt[0]));
}

export function generateKeyPair() {
  while (true) {
    const raw = new Uint8Array(32);
    globalThis.crypto.getRandomValues(raw);
    const privkey = bytesToHex(raw);
    if (isValidPrivKey(privkey)) {
      return {
        privkey,
        pubkey: getPublicKey(privkey)
      };
    }
  }
}

export function defaultNickFromPubkey(pubkey) {
  const tag = String(pubkey || "0000").slice(0, 4).toUpperCase();
  return `\u0130zleyici #${tag}`;
}

export async function schnorrSign(msgHex32, privHex) {
  if (typeof msgHex32 !== "string" || !/^[0-9a-f]{64}$/i.test(msgHex32)) {
    throw new Error("Message hash must be 32-byte hex");
  }
  if (!isValidPrivKey(privHex)) {
    throw new Error("Invalid private key");
  }

  const d0 = BigInt(`0x${privHex}`);
  const Ppt = pointMul(d0);
  const d = (Ppt[1] & 1n) === 0n ? d0 : N - d0;

  const aux = new Uint8Array(32);
  globalThis.crypto.getRandomValues(aux);
  const auxHash = await taggedHash("BIP0340/aux", aux);
  const t = d ^ bytesToBigInt(auxHash);

  const px = numTo32Bytes(Ppt[0]);
  const msg = hexToBytes(msgHex32);
  const nonceHash = await taggedHash("BIP0340/nonce", numTo32Bytes(t), px, msg);
  const k0 = mod(bytesToBigInt(nonceHash), N);
  if (k0 === 0n) throw new Error("Zero nonce");

  const R = pointMul(k0);
  const k = (R[1] & 1n) === 0n ? k0 : N - k0;
  const rx = numTo32Bytes(R[0]);

  const eHash = await taggedHash("BIP0340/challenge", rx, px, msg);
  const e = mod(bytesToBigInt(eHash), N);
  const s = mod(k + e * d, N);

  return bytesToHex(concatBytes(rx, numTo32Bytes(s)));
}

export async function schnorrVerify(msgHex32, sigHex64, pubkeyHex32) {
  try {
    if (
      !/^[0-9a-f]{64}$/i.test(msgHex32) ||
      !/^[0-9a-f]{128}$/i.test(sigHex64) ||
      !/^[0-9a-f]{64}$/i.test(pubkeyHex32)
    ) {
      return false;
    }

    const Ppt = liftX(BigInt(`0x${pubkeyHex32}`));
    if (!Ppt) return false;

    const r = BigInt(`0x${sigHex64.slice(0, 64)}`);
    const s = BigInt(`0x${sigHex64.slice(64, 128)}`);
    if (r >= P || s >= N) return false;

    const rx = hexToBytes(sigHex64.slice(0, 64));
    const px = hexToBytes(pubkeyHex32);
    const msg = hexToBytes(msgHex32);

    const eHash = await taggedHash("BIP0340/challenge", rx, px, msg);
    const e = mod(bytesToBigInt(eHash), N);

    const sG = pointMulJac(s);
    const minusEP = e === 0n ? JAC_ZERO : pointMulJac(N - e, Ppt);
    const R = jacToAffine(jacAdd(sG, minusEP));

    if (!R) return false;
    if ((R[1] & 1n) !== 0n) return false;
    return R[0] === r;
  } catch {
    return false;
  }
}