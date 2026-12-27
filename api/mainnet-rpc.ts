import type { IncomingMessage, ServerResponse } from "node:http";

type VercelReq = IncomingMessage & {
  body?: unknown;
};

const UPSTREAM_MAINNET_RPCS = [
  "https://rpc.lightsail.network",
  "https://soroban-rpc.mainnet.stellar.gateway.fm",
  "https://mainnet.sorobanrpc.com",
];

// Strictly read-only Soroban RPC methods ($0 Mainnet telemetry — never broadcasts transactions).
const ALLOWED_READONLY_METHODS = new Set([
  "getLatestLedger",
  "getLedgerEntries",
  "simulateTransaction",
  "getNetwork",
  "getHealth",
]);

function setCors(res: ServerResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Client-Name, X-Client-Version");
  res.setHeader("Access-Control-Max-Age", "86400");
}

export default async function handler(req: VercelReq, res: ServerResponse) {
  setCors(res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return;
  }

  let bodyText: string;
  try {
    if (req.body !== undefined && req.body !== null) {
      bodyText = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    } else {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of req) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        total += buf.length;
        if (total > 64 * 1024) {
          res.statusCode = 413;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "Payload too large" }));
          return;
        }
        chunks.push(buf);
      }
      bodyText = Buffer.concat(chunks).toString("utf8");
    }
    const parsed = JSON.parse(bodyText) as { method?: unknown };
    if (typeof parsed.method !== "string" || !ALLOWED_READONLY_METHODS.has(parsed.method)) {
      res.statusCode = 403;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: `Only read-only Soroban RPC methods are allowed (blocked: ${String(parsed.method)})`,
        }),
      );
      return;
    }
  } catch {
    res.statusCode = 400;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Invalid JSON-RPC request body" }));
    return;
  }

  let lastStatus = 502;
  let lastBody = JSON.stringify({ error: "All public Stellar Mainnet RPCs failed" });
  for (const upstreamUrl of UPSTREAM_MAINNET_RPCS) {
    try {
      const upstream = await fetch(upstreamUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: bodyText,
        signal: AbortSignal.timeout(12_000),
      });
      const text = await upstream.text();
      if (upstream.ok) {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(text);
        return;
      }
      lastStatus = upstream.status;
      lastBody = text || lastBody;
    } catch {
      // Try next public Mainnet RPC endpoint.
    }
  }

  res.statusCode = lastStatus;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(lastBody);
}
