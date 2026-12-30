import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Address, Keypair, Networks, rpc, scValToNative } from "@stellar/stellar-sdk";
import {
  BLEND_V2_1_TESTNET_POOL_ID,
  BLEND_V2_1_TESTNET_RESERVE_TOKEN_IDS,
} from "../adapters/blend.js";
import { DEMO_POOL_ID, DEMO_TOKEN_ID } from "../demo-network.js";
import {
  DEFAULT_EXIT_EXPIRY_LEDGERS,
  POSTERN_TESTNET_CONTRACT_ID,
  createTestnetServer,
  fundTestnetAccount,
  isTicketCancelled,
  isTicketUsed,
  prepareExitTransaction,
  readContract,
  tryLand,
} from "../sdk/index.js";
import { PoolDangerMonitor, createRpcPoolDangerReader } from "../watcher/triggers.js";
import {
  createRelayerApp,
  type PendingTxCheckResult,
  type PreflightExitResult,
} from "./relayer-http.js";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "0.0.0.0";
const DATA_DIR = path.resolve(
  process.env.POSTERN_DATA_DIR ?? path.join(process.cwd(), ".postern-relayer"),
);
const POLL_MS = Math.max(4000, Number(process.env.POSTERN_POLL_MS ?? 5000));
const MAX_WATCHING_EXITS = Number(process.env.POSTERN_MAX_WATCHING_EXITS ?? 250);
const MAX_WATCHING_PER_SIGNER = Number(process.env.POSTERN_MAX_WATCHING_PER_SIGNER ?? 10);
const MAX_COMPLETED_HISTORY = Number(process.env.POSTERN_MAX_COMPLETED_HISTORY ?? 250);
const MAX_PREFLIGHTS_PER_TICK = Number(process.env.POSTERN_MAX_PREFLIGHTS_PER_TICK ?? 16);
const HEALTH_LEDGER_CACHE_MS = Number(process.env.POSTERN_HEALTH_LEDGER_CACHE_MS ?? 2500);
const MAX_EXPIRY_LEDGERS = Number(
  process.env.POSTERN_MAX_EXPIRY_LEDGERS ?? DEFAULT_EXIT_EXPIRY_LEDGERS,
);
const MAX_ONCHAIN_FAILURES = Number(process.env.POSTERN_MAX_ONCHAIN_FAILURES ?? 3);
const MAX_RESOURCE_FEE_STROOPS = BigInt(
  process.env.POSTERN_MAX_RESOURCE_FEE_STROOPS ?? "2000000", // 0.2 XLM ceiling per tx
);
const MAX_DAILY_SPEND_STROOPS = BigInt(
  process.env.POSTERN_MAX_DAILY_SPEND_STROOPS ?? "50000000", // 5 XLM/24h aggregate sponsor budget
);
const MAX_DAILY_SPEND_PER_SIGNER_STROOPS = BigInt(
  process.env.POSTERN_MAX_DAILY_SPEND_PER_SIGNER_STROOPS ?? "10000000", // 1 XLM/24h per signer sub-cap
);
function parseCsvEnv(raw: string | undefined, fallback: string[], lowercase = false): string[] {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  const items = trimmed
    .split(",")
    .map((s) => (lowercase ? s.trim().toLowerCase() : s.trim()))
    .filter(Boolean);
  return items.length > 0 ? items : fallback;
}

const ALLOWED_POSTERN_ID =
  process.env.POSTERN_CONTRACT_ID?.trim() || POSTERN_TESTNET_CONTRACT_ID;
const ALLOWED_TARGET_IDS = parseCsvEnv(process.env.POSTERN_ALLOWED_TARGETS, [
  BLEND_V2_1_TESTNET_POOL_ID,
  DEMO_POOL_ID,
]);
const ALLOWED_TARGET_WASM_HASHES = parseCsvEnv(
  process.env.POSTERN_ALLOWED_CODE_HASHES,
  [],
  true,
);
const ALLOWED_TOKEN_IDS = parseCsvEnv(process.env.POSTERN_ALLOWED_TOKENS, [
  ...BLEND_V2_1_TESTNET_RESERVE_TOKEN_IDS,
  DEMO_TOKEN_ID,
]);
const TRUST_PROXY = process.env.POSTERN_TRUST_PROXY === "true";
const PROXY_SECRET = process.env.POSTERN_PROXY_SECRET;
const REQUIRE_PROXY_SECRET = process.env.POSTERN_REQUIRE_PROXY_SECRET === "true";

const rpcServer = createTestnetServer(process.env.STELLAR_RPC_URL);

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}

function loadOrCreateRelayerKeypair(): Keypair {
  if (process.env.POSTERN_RELAYER_SECRET) {
    return Keypair.fromSecret(process.env.POSTERN_RELAYER_SECRET.trim());
  }
  ensureDataDir();
  const keyFile = path.join(DATA_DIR, "relayer.json");
  if (fs.existsSync(keyFile)) {
    const parsed = JSON.parse(fs.readFileSync(keyFile, "utf8")) as {
      secret?: string;
    };
    if (parsed.secret) {
      return Keypair.fromSecret(parsed.secret);
    }
  }
  const kp = Keypair.random();
  fs.writeFileSync(
    keyFile,
    JSON.stringify({ publicKey: kp.publicKey(), secret: kp.secret() }, null, 2),
    { mode: 0o600 },
  );
  return kp;
}

async function ensureRelayerFunded(relayer: Keypair): Promise<void> {
  try {
    await rpcServer.getAccount(relayer.publicKey());
  } catch {
    console.log(
      `[postern-relayer] Funding Testnet relayer ${relayer.publicKey()} via Friendbot…`,
    );
    await fundTestnetAccount(relayer.publicKey());
  }
}

function resolveGitSha(): string | null {
  if (process.env.POSTERN_GIT_SHA?.trim()) {
    return process.env.POSTERN_GIT_SHA.trim();
  }
  try {
    const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return sha || null;
  } catch {
    return null;
  }
}

async function main() {
  const relayer = loadOrCreateRelayerKeypair();
  await ensureRelayerFunded(relayer);
  const gitSha = resolveGitSha();
  const dangerMonitor = new PoolDangerMonitor(
    createRpcPoolDangerReader(rpcServer, relayer.publicKey(), Networks.TESTNET),
  );
  // Fetch price history now, so the first held exit does not wait for it.
  void dangerMonitor.check(BLEND_V2_1_TESTNET_POOL_ID).catch(() => undefined);

  const app = createRelayerApp({
    dataDir: DATA_DIR,
    relayerPublicKey: relayer.publicKey(),
    gitSha,
    allowedPosternId: ALLOWED_POSTERN_ID,
    allowedTargetIds: ALLOWED_TARGET_IDS,
    allowedTargetWasmHashes: ALLOWED_TARGET_WASM_HASHES,
    allowedTokenIds: ALLOWED_TOKEN_IDS,
    maxPreflightsPerTick: MAX_PREFLIGHTS_PER_TICK,
    healthLedgerCacheMs: HEALTH_LEDGER_CACHE_MS,
    maxExpiryLedgers: MAX_EXPIRY_LEDGERS,
    maxOnChainFailures: MAX_ONCHAIN_FAILURES,
    maxDailySpendStroops: MAX_DAILY_SPEND_STROOPS,
    maxDailySpendPerSignerStroops: MAX_DAILY_SPEND_PER_SIGNER_STROOPS,
    maxFeePerTxStroops: MAX_RESOURCE_FEE_STROOPS + 100_000n,
    maxWatchingExits: MAX_WATCHING_EXITS,
    maxWatchingPerSigner: MAX_WATCHING_PER_SIGNER,
    maxCompletedHistory: MAX_COMPLETED_HISTORY,
    trustProxy: TRUST_PROXY,
    proxySecret: PROXY_SECRET,
    requireProxySecret: REQUIRE_PROXY_SECRET,
    getLatestLedger: async () => (await rpcServer.getLatestLedger()).sequence,
    checkPoolDanger: (target) => dangerMonitor.check(target),
    readPoolCash: async (target, token) =>
      readContract<bigint>(
        rpcServer,
        token,
        "balance",
        [Address.fromString(target).toScVal()],
        relayer.publicKey(),
      ),
    preflightExit: async (bundle): Promise<PreflightExitResult> => {
      const latest = await rpcServer.getLatestLedger();
      if (latest.sequence > bundle.terms.validUntil) {
        return {
          status: "expired",
          reason: `Current ledger ${latest.sequence} > validUntil ${bundle.terms.validUntil}`,
        };
      }
      const [cancelled, used] = await Promise.all([
        isTicketCancelled(
          rpcServer,
          bundle.posternId,
          bundle.signer,
          bundle.terms.ticketHex,
          relayer.publicKey(),
          bundle.networkPassphrase,
        ),
        isTicketUsed(
          rpcServer,
          bundle.posternId,
          bundle.signer,
          bundle.terms.ticketHex,
          relayer.publicKey(),
          bundle.networkPassphrase,
        ),
      ]);
      if (cancelled) {
        return {
          status: "cancelled",
          reason: `Ticket ${bundle.terms.ticketHex} is cancelled on-chain`,
        };
      }
      if (used) {
        return {
          status: "already_used",
          reason: `Ticket ${bundle.terms.ticketHex} has already been consumed on-chain`,
        };
      }
      const prep = await prepareExitTransaction(rpcServer, relayer.publicKey(), bundle, {
        timeoutSeconds: 15,
        maxResourceFeeStroops: MAX_RESOURCE_FEE_STROOPS,
      });
      if (!prep.ok) {
        return {
          status: "preflight_rejected",
          reason: prep.reason,
          retryable: prep.retryable,
          contractErrorCode: prep.contractErrorCode,
          errorName: prep.errorName,
        };
      }
      return { status: "ready", prepared: prep.prepared };
    },
    checkTransaction: async (txHash): Promise<PendingTxCheckResult> => {
      const tx = await rpcServer.getTransaction(txHash);
      if (tx.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        const gain = tx.returnValue ? BigInt(scValToNative(tx.returnValue)) : 0n;
        return {
          status: "landed",
          txHash,
          ledger: tx.ledger,
          gain,
          envelopeXdr: tx.envelopeXdr.toXDR("base64"),
        };
      }
      if (tx.status === rpc.Api.GetTransactionStatus.FAILED) {
        return {
          status: "failed",
          txHash,
          ledger: tx.ledger,
          error: "Transaction failed on-chain",
          envelopeXdr: tx.envelopeXdr.toXDR("base64"),
        };
      }
      return { status: "not_found" };
    },
    executeLand: async (bundle, hooks) => {
      // Bound inline confirmation poll strictly under Vercel's 25s proxy timeout
      const result = await tryLand(rpcServer, relayer, bundle, {
        skipStatusPrecheck: true,
        timeoutSeconds: 15,
        pollIntervalMs: 2000,
        maxPollAttempts: 4,
        maxResourceFeeStroops: MAX_RESOURCE_FEE_STROOPS,
        prepared: hooks?.prepared,
        onSubmitted: hooks?.onSubmitted,
      });
      if (result.status === "landed") {
        console.log(
          `[postern-relayer] Landed signer=${bundle.signer.slice(0, 8)} ticket=${bundle.terms.ticketHex.slice(0, 12)} tx=${result.txHash} gain=${result.gain}`,
        );
      }
      return result;
    },
  });

  app.loadExits();

  // Lightweight ledger-close watcher — idles at 0 RPC calls when no exits are watching
  setInterval(() => {
    void app.pollOnce();
  }, POLL_MS);

  app.server.listen(PORT, HOST, () => {
    console.log(
      `[postern-relayer] Listening on http://${HOST}:${PORT} | Testnet relayer ${relayer.publicKey()} | maxWatching=${MAX_WATCHING_EXITS}`,
    );
  });
}

void main();
