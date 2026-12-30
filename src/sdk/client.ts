import { Keypair, Networks, rpc } from "@stellar/stellar-sdk";
import {
  buildExit,
  cancelExit,
  inspectBundleOffline,
  isTicketCancelled,
  isTicketUsed,
  signExit,
  tryLand,
} from "./postern.js";
import {
  DEFAULT_TESTNET_RPC,
  createTestnetServer,
  resolveTargetWasmHash,
  type WaitTxResult,
} from "./rpc.js";
import type {
  BuildExitInput,
  BuiltExit,
  BundleInspection,
  ExitSigner,
  SignExitOptions,
  SignedExitBundle,
  TryLandOptions,
  TryLandResult,
} from "./types.js";

/** Live immutable, adminless Postern contract deployed on Stellar Testnet (immutable with exit_with_tip). */
export const POSTERN_TESTNET_CONTRACT_ID =
  "CD36ARBPVS37JV6MFNICMOTOHFV5IPZXXT6JDOWCPGKJKBUH2QGXTCFZ";

/** Verified Wasm hash of the immutable Postern contract on Stellar Testnet. */
export const POSTERN_TESTNET_WASM_HASH =
  "01c994d18d1ff779abb90e5bc584223c3b5afefc317fea469a0cfeec80a5e26f";

/** Default signed exit lifetime (~24h at ~5s/ledger, matching the web UI's 24h cap). */
export const DEFAULT_EXIT_EXPIRY_LEDGERS = 17_280;

/** Public Postern Testnet Cloud Relayer endpoint (Vercel HTTPS proxy -> Azure relayer). */
export const POSTERN_CLOUD_RELAYER_URL =
  "https://postern-phi.vercel.app/api/relayer";

export interface RelayerHealthResponse {
  ok: boolean;
  storeOk?: boolean;
  rpcOk?: boolean;
  degraded?: boolean;
  stateLoadError?: string | null;
  service: string;
  gitSha?: string | null;
  network: "testnet";
  relayerPublicKey: string;
  latestLedger: number;
  lastProcessedLedger?: number;
  watchedCount: number;
  maxWatchingExits?: number;
  landedCount: number;
  totalTracked?: number;
  dailySpendStroops?: string;
  maxDailySpendStroops?: string;
  uptimeSeconds: number;
}

export interface RelayedExitRecord {
  ticketHex: string;
  signer?: string;
  state: "watching" | "landed" | "cancelled" | "expired" | "used" | "refused";
  txHash: string | null;
  ledger: number | null;
  gain: string | null;
  lastReason: string | null;
  attempts: number;
  updatedAt: number;
  relayerPublicKey: string;
  /** Present only for exits sent with `holdUntil: "pool-danger"`. */
  trigger?: { status: "holding" | "fired"; firedAt: number | null; reason: string | null };
}

export interface RelayerClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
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

/**
 * Lightweight HTTP client for submitting signed Postern exits to a hosted or self-hosted
 * Postern Relayer (unrelated fee payer + ledger-close watcher).
 */
export class PosternRelayerClient {
  public readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: RelayerClientOptions | string = {}) {
    const resolved = typeof options === "string" ? { baseUrl: options } : options;
    this.baseUrl = (resolved.baseUrl ?? POSTERN_CLOUD_RELAYER_URL).replace(/\/+$/u, "");
    this.fetchImpl = resolved.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = resolved.timeoutMs ?? 25_000;
  }

  async health(): Promise<RelayerHealthResponse> {
    const res = await this.fetchImpl(`${this.baseUrl}/health`, {
      signal: AbortSignal.timeout(Math.min(this.timeoutMs, 10_000)),
    });
    const data = await parseJsonSafe<Partial<RelayerHealthResponse> & { error?: string }>(res);
    if (!res.ok || !data?.ok || typeof data.relayerPublicKey !== "string") {
      throw new Error(data?.error ?? `Relayer health check failed (HTTP ${res.status})`);
    }
    return data as RelayerHealthResponse;
  }

  async submitExit(bundle: SignedExitBundle): Promise<RelayedExitRecord> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ bundle }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const data = await parseJsonSafe<{
      ok?: boolean;
      exit?: RelayedExitRecord;
      error?: string;
    }>(res);
    if (!res.ok || !data?.ok || !data.exit) {
      throw new Error(data?.error ?? `Relayer rejected exit (HTTP ${res.status})`);
    }
    return data.exit;
  }

  async getExitStatus(
    ticketHex: string,
    signer?: string,
  ): Promise<RelayedExitRecord | null> {
    const query = signer ? `?signer=${encodeURIComponent(signer)}` : "";
    const res = await this.fetchImpl(`${this.baseUrl}/api/exits/${ticketHex}${query}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(Math.min(this.timeoutMs, 10_000)),
    });
    if (res.status === 404) return null;
    const data = await parseJsonSafe<{
      ok?: boolean;
      exit?: RelayedExitRecord;
      error?: string;
    }>(res);
    if (!res.ok || !data?.ok || !data.exit) {
      throw new Error(data?.error ?? `Relayer status lookup failed (HTTP ${res.status})`);
    }
    return data.exit;
  }

  async triggerLand(bundle: SignedExitBundle): Promise<RelayedExitRecord> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/api/exits/${bundle.terms.ticketHex}/land`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ bundle }),
        signal: AbortSignal.timeout(this.timeoutMs),
      },
    );
    const data = await parseJsonSafe<{
      ok?: boolean;
      exit?: RelayedExitRecord;
      error?: string;
    }>(res);
    if (!res.ok || !data?.ok || !data.exit) {
      throw new Error(data?.error ?? `Relayer land attempt failed (HTTP ${res.status})`);
    }
    return data.exit;
  }
}

export interface PosternClientOptions {
  /** Soroban RPC URL (defaults to public Stellar Testnet RPC). */
  rpcUrl?: string;
  /** Optional pre-constructed `@stellar/stellar-sdk` `rpc.Server`. */
  server?: rpc.Server;
  /** Postern contract address (defaults to immutable Testnet deployment). */
  posternId?: string;
  /** Stellar network passphrase (defaults to `Networks.TESTNET`). */
  networkPassphrase?: string;
  /** Optional hosted or self-hosted Postern Relayer base URL. */
  relayerUrl?: string;
  /** Optional custom `fetch` implementation for relayer requests. */
  fetchImpl?: typeof fetch;
}

/**
 * High-level, ergonomic Postern SDK client for Stellar Soroban wallets,
 * lending dashboards, curators, and bots.
 */
export class PosternClient {
  public readonly server: rpc.Server;
  public readonly posternId: string;
  public readonly networkPassphrase: string;
  public readonly relayer: PosternRelayerClient;

  constructor(options: PosternClientOptions = {}) {
    this.server = options.server ?? createTestnetServer(options.rpcUrl ?? DEFAULT_TESTNET_RPC);
    this.posternId = options.posternId ?? POSTERN_TESTNET_CONTRACT_ID;
    this.networkPassphrase = options.networkPassphrase ?? Networks.TESTNET;
    this.relayer = new PosternRelayerClient({
      baseUrl: options.relayerUrl ?? POSTERN_CLOUD_RELAYER_URL,
      fetchImpl: options.fetchImpl,
    });
  }

  async getLatestLedger(): Promise<number> {
    return (await this.server.getLatestLedger()).sequence;
  }

  /**
   * Resolves a target contract's executable Wasm hash on-chain (including CAP-85 ExternalRef beacons).
   */
  async resolveTargetWasmHash(
    targetContractId: string,
  ): ReturnType<typeof resolveTargetWasmHash> {
    return resolveTargetWasmHash(this.server, targetContractId);
  }

  /**
   * Builds a deterministic `postern.exit(...)` authorization tree 100% offline.
   */
  buildExit(input: Omit<BuildExitInput, "posternId"> & { posternId?: string }): BuiltExit {
    return buildExit({
      ...input,
      posternId: input.posternId ?? this.posternId,
    });
  }

  /**
   * Signs a built exit into a portable, secret-free `SignedExitBundle`
   * using either a Stellar `Keypair` or a browser wallet `SigningCallback` (e.g. Freighter).
   */
  async signExit(
    built: BuiltExit,
    signer: ExitSigner,
    options: SignExitOptions = {},
  ): Promise<SignedExitBundle> {
    return signExit(built, signer, {
      networkPassphrase: this.networkPassphrase,
      ...options,
    });
  }

  /**
   * Verifies a `SignedExitBundle`'s structure, ExitTerms binding, and Ed25519 Soroban auth signature offline.
   */
  inspectBundleOffline(bundle: SignedExitBundle): BundleInspection {
    return inspectBundleOffline(bundle);
  }

  /**
   * Attempts to land a pre-signed exit on-chain directly using any unrelated `feePayer` keypair.
   */
  async tryLand(
    feePayer: Keypair,
    bundle: SignedExitBundle,
    options: TryLandOptions = {},
  ): Promise<TryLandResult> {
    return tryLand(this.server, feePayer, bundle, options);
  }

  /**
   * Durably cancels a ticket on-chain (persisted at max TTL) so the signed exit can never land.
   */
  async cancelExit(signer: Keypair, ticketHex: string): Promise<WaitTxResult> {
    return cancelExit(
      this.server,
      signer,
      this.posternId,
      ticketHex,
      this.networkPassphrase,
    );
  }

  async isTicketCancelled(
    signer: string,
    ticketHex: string,
    sourcePublicKey = signer,
  ): Promise<boolean> {
    return isTicketCancelled(
      this.server,
      this.posternId,
      signer,
      ticketHex,
      sourcePublicKey,
      this.networkPassphrase,
    );
  }

  async isTicketUsed(
    signer: string,
    ticketHex: string,
    sourcePublicKey = signer,
  ): Promise<boolean> {
    return isTicketUsed(
      this.server,
      this.posternId,
      signer,
      ticketHex,
      sourcePublicKey,
      this.networkPassphrase,
    );
  }

  async relayerHealth(): Promise<RelayerHealthResponse> {
    return this.relayer.health();
  }

  async submitToRelayer(bundle: SignedExitBundle): Promise<RelayedExitRecord> {
    return this.relayer.submitExit(bundle);
  }

  async getRelayedExitStatus(
    ticketHex: string,
    signer?: string,
  ): Promise<RelayedExitRecord | null> {
    return this.relayer.getExitStatus(ticketHex, signer);
  }

  async triggerRelayerLand(bundle: SignedExitBundle): Promise<RelayedExitRecord> {
    return this.relayer.triggerLand(bundle);
  }
}
