import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { Address, Keypair } from "@stellar/stellar-sdk";
import {
  createTestnetServer,
  fundTestnetAccount,
  inspectBundleOffline,
  readContract,
  tryLand,
  type SignedExitBundle,
} from "../sdk/index.js";
import {
  runDeduplicatedLedgerTick,
  type TrackedExitItem as StoredExit,
} from "./relayer-engine.js";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "0.0.0.0";
const DATA_DIR = path.resolve(
  process.env.POSTERN_DATA_DIR ?? path.join(process.cwd(), ".postern-relayer"),
);
const POLL_MS = Math.max(4000, Number(process.env.POSTERN_POLL_MS ?? 5000));
const MAX_BODY_BYTES = 32 * 1024;
const MAX_STORED_EXITS = 250;

const server = createTestnetServer(process.env.STELLAR_RPC_URL);
const startedAt = Date.now();
let latestLedger = 0;
let polling = false;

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

const exitsFile = path.join(DATA_DIR, "exits.json");
const exits = new Map<string, StoredExit>();

function loadExits() {
  try {
    if (!fs.existsSync(exitsFile)) return;
    const raw = JSON.parse(fs.readFileSync(exitsFile, "utf8")) as StoredExit[];
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      if (item?.ticketHex && item.bundle?.authEntryXdr) {
        exits.set(item.ticketHex, item);
      }
    }
  } catch {
    // Start fresh if state file is unreadable.
  }
}

function saveExits() {
  try {
    ensureDataDir();
    const list = Array.from(exits.values())
      .sort((a, b) => b.addedAt - a.addedAt)
      .slice(0, MAX_STORED_EXITS);
    fs.writeFileSync(exitsFile, JSON.stringify(list, null, 2), { mode: 0o600 });
  } catch {
    // Non-fatal persistence error.
  }
}

function summarize(item: StoredExit, relayerPublicKey: string) {
  return {
    ticketHex: item.ticketHex,
    state: item.state,
    txHash: item.txHash ?? null,
    ledger: item.ledger ?? null,
    gain: item.gain ?? null,
    lastReason: item.lastReason ?? null,
    attempts: item.attempts,
    updatedAt: item.updatedAt,
    relayerPublicKey,
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Payload too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8").trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

async function ensureRelayerFunded(relayer: Keypair): Promise<void> {
  try {
    await server.getAccount(relayer.publicKey());
  } catch {
    console.log(
      `[postern-relayer] Funding Testnet relayer ${relayer.publicKey()} via Friendbot…`,
    );
    await fundTestnetAccount(relayer.publicKey());
  }
}

const inFlightTickets = new Set<string>();

async function attemptExit(relayer: Keypair, item: StoredExit): Promise<StoredExit> {
  if (item.state !== "watching") return item;
  if (inFlightTickets.has(item.ticketHex)) return item;
  inFlightTickets.add(item.ticketHex);
  item.attempts += 1;
  item.updatedAt = Date.now();
  try {
    const result = await tryLand(server, relayer, item.bundle);
    if (item.state !== "watching") return item;
    if (result.status === "landed") {
      item.state = "landed";
      item.txHash = result.txHash;
      item.ledger = result.ledger;
      item.gain = result.gain.toString();
      item.lastReason = undefined;
      console.log(
        `[postern-relayer] Landed ticket=${item.ticketHex.slice(0, 12)} tx=${result.txHash} gain=${result.gain}`,
      );
    } else if (result.status === "cancelled" || result.status === "expired") {
      item.state = result.status;
      item.lastReason = result.reason;
    } else if (result.status === "already_used") {
      item.state = "used";
      item.lastReason = result.reason;
    } else if (result.status === "preflight_rejected") {
      item.lastReason = result.errorName
        ? `#${result.contractErrorCode} ${result.errorName}: ${result.reason}`
        : result.reason;
      if (!result.retryable) {
        item.state = "refused";
      }
    } else if (result.status === "failed_onchain") {
      item.lastReason = result.error;
    }
  } catch (err) {
    item.lastReason =
      err instanceof Error ? err.message.split("\n")[0] : "Relayer RPC error";
  } finally {
    inFlightTickets.delete(item.ticketHex);
  }
  saveExits();
  return item;
}

async function main() {
  loadExits();
  const relayer = loadOrCreateRelayerKeypair();
  await ensureRelayerFunded(relayer);

  try {
    latestLedger = (await server.getLatestLedger()).sequence;
  } catch {
    // Will update on next poll.
  }

  // Lightweight ledger-close watcher — idles at 0 RPC calls when no exits are watching
  setInterval(() => {
    void (async () => {
      if (polling) return;
      const watchingItems = Array.from(exits.values()).filter(
        (e) => e.state === "watching",
      );
      if (watchingItems.length === 0) return;

      polling = true;
      try {
        const ledger = (await server.getLatestLedger()).sequence;
        if (ledger <= latestLedger) return;
        latestLedger = ledger;

        await runDeduplicatedLedgerTick({
          ledger,
          items: watchingItems,
          readPoolCash: async (target, token) =>
            readContract<bigint>(
              server,
              token,
              "balance",
              [Address.fromString(target).toScVal()],
              relayer.publicKey(),
            ),
          onActionable: async (item) => {
            await attemptExit(relayer, item);
          },
        });
        saveExits();
      } catch {
        // Retry next interval.
      } finally {
        polling = false;
      }
    })();
  }, POLL_MS);

  const httpServer = http.createServer((req, res) => {
    void (async () => {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        });
        res.end();
        return;
      }

      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const pathname = url.pathname.replace(/\/+$/u, "") || "/";

      try {
        if (req.method === "GET" && (pathname === "/" || pathname === "/health")) {
          try {
            latestLedger = (await server.getLatestLedger()).sequence;
          } catch {
            // Use cached ledger.
          }
          const all = Array.from(exits.values());
          sendJson(res, 200, {
            ok: true,
            service: "postern-relayer",
            network: "testnet",
            relayerPublicKey: relayer.publicKey(),
            latestLedger,
            watchedCount: all.filter((e) => e.state === "watching").length,
            landedCount: all.filter((e) => e.state === "landed").length,
            totalTracked: all.length,
            uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
          });
          return;
        }

        if (req.method === "POST" && pathname === "/api/exits") {
          const body = (await readJsonBody(req)) as { bundle?: SignedExitBundle };
          const bundle = body?.bundle ?? (body as unknown as SignedExitBundle);
          if (!bundle || typeof bundle !== "object" || typeof bundle.authEntryXdr !== "string") {
            sendJson(res, 400, { ok: false, error: "Missing SignedExitBundle payload." });
            return;
          }
          if (bundle.network !== "testnet") {
            sendJson(res, 400, { ok: false, error: "Testnet bundles only." });
            return;
          }
          const inspection = inspectBundleOffline(bundle);
          if (!inspection.valid || !inspection.signatureVerified) {
            sendJson(res, 400, {
              ok: false,
              error: inspection.errors[0] ?? "Invalid Ed25519 Soroban authorization entry.",
            });
            return;
          }

          const ticketHex = bundle.terms.ticketHex;
          let item = exits.get(ticketHex);
          if (!item) {
            item = {
              ticketHex,
              bundle,
              state: "watching",
              addedAt: Date.now(),
              updatedAt: Date.now(),
              attempts: 0,
            };
            exits.set(ticketHex, item);
            saveExits();
          }

          // Run one immediate preflight / land attempt right away
          await attemptExit(relayer, item);
          sendJson(res, 200, {
            ok: true,
            exit: summarize(item, relayer.publicKey()),
          });
          return;
        }

        const statusMatch = pathname.match(/^\/api\/exits\/([0-9a-f]{64})$/u);
        if (req.method === "GET" && statusMatch?.[1]) {
          const item = exits.get(statusMatch[1]);
          if (!item) {
            sendJson(res, 404, { ok: false, error: "Exit ticket not registered." });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            exit: summarize(item, relayer.publicKey()),
          });
          return;
        }

        const landMatch = pathname.match(/^\/api\/exits\/([0-9a-f]{64})\/land$/u);
        if (req.method === "POST" && landMatch?.[1]) {
          const ticketHex = landMatch[1];
          let item = exits.get(ticketHex);
          if (!item) {
            const body = (await readJsonBody(req)) as { bundle?: SignedExitBundle };
            if (body?.bundle?.authEntryXdr) {
              const check = inspectBundleOffline(body.bundle);
              if (check.valid && check.signatureVerified) {
                item = {
                  ticketHex,
                  bundle: body.bundle,
                  state: "watching",
                  addedAt: Date.now(),
                  updatedAt: Date.now(),
                  attempts: 0,
                };
                exits.set(ticketHex, item);
              }
            }
          }
          if (!item) {
            sendJson(res, 404, { ok: false, error: "Exit ticket not found on relayer." });
            return;
          }
          await attemptExit(relayer, item);
          sendJson(res, 200, {
            ok: true,
            exit: summarize(item, relayer.publicKey()),
          });
          return;
        }

        sendJson(res, 404, { ok: false, error: "Not found." });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Internal server error.";
        sendJson(res, 500, { ok: false, error: msg });
      }
    })();
  });

  httpServer.listen(PORT, HOST, () => {
    console.log(
      `[postern-relayer] Listening on http://${HOST}:${PORT} | Testnet relayer ${relayer.publicKey()}`,
    );
  });
}

void main();
