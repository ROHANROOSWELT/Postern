import type { SignedExitBundle } from "../../sdk/types.js";

export interface CloudRelayerHealth {
  ok: true;
  service: string;
  network: "testnet";
  relayerPublicKey: string;
  latestLedger: number;
  watchedCount: number;
  landedCount: number;
  uptimeSeconds: number;
}

export interface RelayedExitStatus {
  ticketHex: string;
  state: "watching" | "landed" | "cancelled" | "expired" | "used" | "refused";
  txHash: string | null;
  ledger: number | null;
  gain: string | null;
  lastReason: string | null;
  attempts: number;
  updatedAt: number;
  relayerPublicKey: string;
  /** Present only for exits held until the pool shows danger. */
  trigger?: { status: "holding" | "fired"; firedAt: number | null; reason: string | null };
}

function getRelayerBase(): string {
  const configured = import.meta.env.VITE_RELAYER_URL;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/u, "");
  }
  return "/api/relayer";
}

/**
 * Checks if the optional Postern Cloud Relayer (Azure backend via Vercel HTTPS proxy,
 * or local `npm run relayer`) is reachable. Fails silently to `null` in standalone mode.
 */
export async function fetchRelayerHealth(): Promise<CloudRelayerHealth | null> {
  try {
    const res = await fetch(`${getRelayerBase()}/health`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<CloudRelayerHealth>;
    if (data.ok && typeof data.relayerPublicKey === "string") {
      return data as CloudRelayerHealth;
    }
    return null;
  } catch {
    return null;
  }
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function registerExitWithCloudRelayer(
  bundle: SignedExitBundle,
): Promise<RelayedExitStatus | null> {
  const res = await fetch(`${getRelayerBase()}/api/exits`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundle }),
    signal: AbortSignal.timeout(25_000),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    exit?: RelayedExitStatus;
    error?: string;
  }>(res);
  if (!res.ok || !data?.ok || !data.exit) {
    throw new Error(data?.error ?? `Cloud relayer rejected exit bundle (HTTP ${res.status}).`);
  }
  return data.exit;
}

export async function fetchCloudExitStatus(
  ticketHex: string,
  signer?: string,
): Promise<RelayedExitStatus | null> {
  try {
    const query = signer ? `?signer=${encodeURIComponent(signer)}` : "";
    const res = await fetch(`${getRelayerBase()}/api/exits/${ticketHex}${query}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = await parseJsonSafe<{ ok?: boolean; exit?: RelayedExitStatus }>(res);
    return data?.ok && data.exit ? data.exit : null;
  } catch {
    return null;
  }
}

export async function triggerCloudRelayerLand(
  bundle: SignedExitBundle,
): Promise<RelayedExitStatus> {
  const res = await fetch(
    `${getRelayerBase()}/api/exits/${bundle.terms.ticketHex}/land`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle }),
      signal: AbortSignal.timeout(28_000),
    },
  );
  const data = await parseJsonSafe<{
    ok?: boolean;
    exit?: RelayedExitStatus;
    error?: string;
  }>(res);
  if (!res.ok || !data?.ok || !data.exit) {
    throw new Error(data?.error ?? `Cloud relayer failed to submit exit (HTTP ${res.status}).`);
  }
  return data.exit;
}
