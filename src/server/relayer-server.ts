import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Address, Keypair } from "@stellar/stellar-sdk";
import {
  DEFAULT_EXIT_EXPIRY_LEDGERS,
  POSTERN_TESTNET_CONTRACT_ID,
  createTestnetServer,
  fundTestnetAccount,
  readContract,
  tryLand,
} from "../sdk/index.js";
import { createRelayerApp } from "./relayer-http.js";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "0.0.0.0";
const DATA_DIR = path.resolve(
  process.env.POSTERN_DATA_DIR ?? path.join(process.cwd(), ".postern-relayer"),
);
const POLL_MS = Math.max(4000, Number(process.env.POSTERN_POLL_MS ?? 5000));
const MAX_WATCHING_EXITS = Number(process.env.POSTERN_MAX_WATCHING_EXITS ?? 250);
const MAX_WATCHING_PER_SIGNER = Number(process.env.POSTERN_MAX_WATCHING_PER_SIGNER ?? 25);
const MAX_COMPLETED_HISTORY = Number(process.env.POSTERN_MAX_COMPLETED_HISTORY ?? 250);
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
const ALLOWED_POSTERN_ID =
  process.env.POSTERN_CONTRACT_ID?.trim() || POSTERN_TESTNET_CONTRACT_ID;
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

  const app = createRelayerApp({
    dataDir: DATA_DIR,
    relayerPublicKey: relayer.publicKey(),
    gitSha,
    allowedPosternId: ALLOWED_POSTERN_ID,
    maxExpiryLedgers: MAX_EXPIRY_LEDGERS,
    maxOnChainFailures: MAX_ONCHAIN_FAILURES,
    maxDailySpendStroops: MAX_DAILY_SPEND_STROOPS,
    maxFeePerTxStroops: MAX_RESOURCE_FEE_STROOPS + 100_000n,
    maxWatchingExits: MAX_WATCHING_EXITS,
    maxWatchingPerSigner: MAX_WATCHING_PER_SIGNER,
    maxCompletedHistory: MAX_COMPLETED_HISTORY,
    trustProxy: TRUST_PROXY,
    proxySecret: PROXY_SECRET,
    requireProxySecret: REQUIRE_PROXY_SECRET,
    getLatestLedger: async () => (await rpcServer.getLatestLedger()).sequence,
    readPoolCash: async (target, token) =>
      readContract<bigint>(
        rpcServer,
        token,
        "balance",
        [Address.fromString(target).toScVal()],
        relayer.publicKey(),
      ),
    executeLand: async (bundle) => {
      // Bound inline confirmation poll strictly under Vercel's 25s proxy timeout
      const result = await tryLand(rpcServer, relayer, bundle, {
        timeoutSeconds: 15,
        pollIntervalMs: 2000,
        maxPollAttempts: 4,
        maxResourceFeeStroops: MAX_RESOURCE_FEE_STROOPS,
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
