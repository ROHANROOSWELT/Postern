import { readFile } from "node:fs/promises";
import path from "node:path";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import {
  DEFAULT_TESTNET_RPC,
  createTestnetServer,
  fundTestnetAccount,
  inspectBundleOffline,
} from "../sdk/index.js";
import type { SignedExitBundle } from "../sdk/types.js";
import {
  PoolDangerMonitor,
  PosternLedgerWatcher,
  createRpcPoolDangerReader,
} from "../watcher/index.js";

function parseArgs(argv: string[]) {
  const bundles: string[] = [];
  let rpcUrl = process.env.STELLAR_RPC_URL ?? DEFAULT_TESTNET_RPC;
  let pollIntervalMs = 2000;
  let maxLedgers = Infinity;
  let once = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--rpc" && argv[i + 1]) {
      rpcUrl = argv[++i]!;
    } else if (a === "--poll-ms" && argv[i + 1]) {
      pollIntervalMs = Number(argv[++i]!);
    } else if (a === "--max-ledgers" && argv[i + 1]) {
      maxLedgers = Number(argv[++i]!);
    } else if (a === "--once") {
      once = true;
    } else if (!a.startsWith("--")) {
      bundles.push(a);
    }
  }
  return { bundles, rpcUrl, pollIntervalMs, maxLedgers, once };
}

async function main() {
  const { bundles, rpcUrl, pollIntervalMs, maxLedgers, once } = parseArgs(process.argv.slice(2));
  if (bundles.length === 0) {
    console.error(
      "Usage: npm run watch -- <bundle.json...> [--rpc <url>] [--poll-ms 2000] [--max-ledgers N] [--once]",
    );
    process.exit(1);
  }

  const server = createTestnetServer(rpcUrl);
  const feePayer = process.env.RELAYER_SECRET
    ? Keypair.fromSecret(process.env.RELAYER_SECRET)
    : Keypair.random();

  if (!process.env.RELAYER_SECRET) {
    console.log(`[watcher] Generated disposable Testnet relayer: ${feePayer.publicKey()}`);
    await fundTestnetAccount(feePayer.publicKey());
  } else {
    console.log(`[watcher] Using configured Testnet relayer: ${feePayer.publicKey()}`);
  }

  const watcher = new PosternLedgerWatcher({
    server,
    feePayer,
    pollIntervalMs,
    dangerMonitor: new PoolDangerMonitor(
      createRpcPoolDangerReader(server, feePayer.publicKey(), Networks.TESTNET),
    ),
    onEvent: (ev) => {
      console.log(
        `[watcher][ledger=${ev.ledger}][${ev.exitId}][${ev.status}] ${ev.message}`,
      );
    },
  });

  for (const file of bundles) {
    const bundle = JSON.parse(await readFile(path.resolve(file), "utf8")) as SignedExitBundle;
    const check = inspectBundleOffline(bundle);
    if (!check.valid) {
      throw new Error(`Invalid SignedExitBundle ${file}: ${check.errors.join("; ")}`);
    }
    const id = watcher.addBundle(bundle, path.basename(file));
    console.log(
      `[watcher] Loaded ${id} from ${file} (signer=${bundle.signer}, target=${bundle.target}, func=${bundle.func}, minGain=${bundle.terms.minGain}, cashBelow=${bundle.terms.cashBelow ?? "none"}, validUntil=${bundle.terms.validUntil})`,
    );
  }

  process.on("SIGINT", () => {
    console.log("[watcher] SIGINT received, stopping...");
    watcher.stop();
  });

  if (once) {
    await watcher.tickOnce(true);
  } else {
    await watcher.start({ stopWhenAllDone: true, maxLedgers });
  }

  console.log("[watcher] Final states:");
  for (const st of watcher.getStates()) {
    console.log(
      `  - ${st.id}: status=${st.status} attempts=${st.attempts} onChainFailures=${st.onChainFailures} lastMessage="${st.lastMessage}"`,
    );
  }
}

main().catch((err) => {
  console.error("[watcher] FAILED:", err);
  process.exit(1);
});
