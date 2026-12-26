import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { ExitTermsInput, NormalizedExitTerms } from "./types.js";

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error(`Invalid hex string: ${hex}`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function xdrBytesToUint8Array(val: Uint8Array | { value: Uint8Array }): Uint8Array {
  return val instanceof Uint8Array ? val : val.value;
}

export function normalizeBytes32(input: Uint8Array | string, label: string): string {
  const bytes = typeof input === "string" ? hexToBytes(input) : input;
  if (bytes.length !== 32) {
    throw new Error(`${label} must be exactly 32 bytes (got ${bytes.length})`);
  }
  return bytesToHex(bytes);
}

export function randomBytes32Hex(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function randomPositiveNonce(): bigint {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  // Mask top bit so value fits in signed i64 (0..2^63-1)
  bytes[0] = (bytes[0] ?? 0) & 0x7f;
  let value = 0n;
  for (const b of bytes) {
    value = (value << 8n) | BigInt(b);
  }
  return value === 0n ? 1n : value;
}

export function normalizeExitTerms(input: ExitTermsInput): NormalizedExitTerms {
  if (input.minGain <= 0n) {
    throw new Error(`minGain must be strictly positive (got ${input.minGain})`);
  }
  const cashBelow = input.cashBelow ?? null;
  if (cashBelow !== null && cashBelow <= 0n) {
    throw new Error(`cashBelow must be strictly positive when set (got ${cashBelow})`);
  }
  if (!Number.isInteger(input.validUntil) || input.validUntil <= 0 || input.validUntil > 0xffffffff) {
    throw new Error(`validUntil must be a positive u32 ledger sequence (got ${input.validUntil})`);
  }
  Address.fromString(input.token);

  return {
    token: input.token,
    minGain: input.minGain,
    cashBelow,
    codeHex: normalizeBytes32(input.code, "code"),
    validUntil: input.validUntil,
    ticketHex: normalizeBytes32(input.ticket, "ticket"),
  };
}

/**
 * Encodes `ExitTerms` as Soroban struct ScVal::Map with keys sorted lexicographically:
 * `cash_below`, `code`, `min_gain`, `ticket`, `token`, `valid_until`.
 */
export function encodeExitTerms(terms: NormalizedExitTerms): xdr.ScVal {
  const cashBelowVal =
    terms.cashBelow === null
      ? xdr.ScVal.scvVoid()
      : nativeToScVal(terms.cashBelow, { type: "i128" });

  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("cash_below"),
      val: cashBelowVal,
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("code"),
      val: xdr.ScVal.scvBytes(hexToBytes(terms.codeHex)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("min_gain"),
      val: nativeToScVal(terms.minGain, { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("ticket"),
      val: xdr.ScVal.scvBytes(hexToBytes(terms.ticketHex)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("token"),
      val: Address.fromString(terms.token).toScVal(),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("valid_until"),
      val: xdr.ScVal.scvU32(terms.validUntil),
    }),
  ]);
}

export function decodeExitTerms(scVal: xdr.ScVal): NormalizedExitTerms {
  if (scVal.type !== "scvMap" || !scVal.map) {
    throw new Error(`ExitTerms ScVal is not a map (got ${scVal.type})`);
  }
  const byKey = new Map<string, xdr.ScVal>();
  for (const e of scVal.map) {
    if (e.key.type !== "scvSymbol") {
      throw new Error(`Unexpected ExitTerms key type: ${e.key.type}`);
    }
    byKey.set(e.key.sym.toString(), e.val);
  }
  const tokenVal = byKey.get("token");
  const minGainVal = byKey.get("min_gain");
  const cashBelowVal = byKey.get("cash_below");
  const codeVal = byKey.get("code");
  const validUntilVal = byKey.get("valid_until");
  const ticketVal = byKey.get("ticket");
  if (!tokenVal || !minGainVal || !cashBelowVal || !codeVal || !validUntilVal || !ticketVal) {
    throw new Error("ExitTerms ScVal missing required fields");
  }
  if (codeVal.type !== "scvBytes" || ticketVal.type !== "scvBytes") {
    throw new Error("ExitTerms code/ticket must be ScValBytes");
  }
  const codeBytes = xdrBytesToUint8Array(codeVal.bytes);
  const ticketBytes = xdrBytesToUint8Array(ticketVal.bytes);
  if (codeBytes.length !== 32 || ticketBytes.length !== 32) {
    throw new Error(
      `ExitTerms code/ticket must be exactly 32 bytes (got code=${codeBytes.length}, ticket=${ticketBytes.length})`,
    );
  }
  if (validUntilVal.type !== "scvU32") {
    throw new Error("ExitTerms valid_until must be ScValU32");
  }

  const cashBelow =
    cashBelowVal.type === "scvVoid" ? null : BigInt(scValToNative(cashBelowVal));

  return {
    token: Address.fromScVal(tokenVal).toString(),
    minGain: BigInt(scValToNative(minGainVal)),
    cashBelow,
    codeHex: bytesToHex(codeBytes),
    validUntil: validUntilVal.u32,
    ticketHex: bytesToHex(ticketBytes),
  };
}

export function encodeScValBase64(val: xdr.ScVal): string {
  return val.toXDR("base64");
}

export function decodeScValBase64(b64: string): xdr.ScVal {
  return xdr.ScVal.fromXDR(b64, "base64");
}

export function parseContractErrorCode(errorText: string): number | undefined {
  const match = errorText.match(/Error\(Contract,\s*#(\d+)\)/);
  if (match && match[1]) {
    return Number(match[1]);
  }
  return undefined;
}
