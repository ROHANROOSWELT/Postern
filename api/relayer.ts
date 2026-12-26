import type { IncomingMessage, ServerResponse } from "node:http";

type VercelReq = IncomingMessage & {
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
};

function firstHeader(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0]?.trim() || undefined;
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function setCorsHeaders(res: ServerResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
}

/**
 * Same-origin & cross-origin HTTPS proxy on Vercel -> Azure VM Postern Relayer backend.
 * Reads `POSTERN_RELAYER_URL` strictly from Vercel environment variables
 * (zero hardcoded IPs in git; falls back cleanly to 503 when unset).
 *
 * Emits CORS headers on all responses (including OPTIONS preflight) so third-party
 * Blend dashboards embedding `@postern/sdk` / `SmoothieArmExitButton` can POST signed
 * exits directly from another origin. Forwards real client IP via `X-Forwarded-For`
 * (plus optional `X-Postern-Proxy-Secret`) and optional `?signer=<G...>` query param.
 */
export default async function handler(req: VercelReq, res: ServerResponse) {
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const upstreamBase = process.env.POSTERN_RELAYER_URL?.replace(/\/+$/u, "");
  if (!upstreamBase) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: false, error: "Cloud relayer not configured." }));
    return;
  }

  const rawPath = req.query?.path;
  let targetPath = "/health";
  if (Array.isArray(rawPath) && rawPath.length > 0) {
    targetPath = `/${rawPath.join("/")}`;
  } else if (typeof rawPath === "string" && rawPath.length > 0) {
    targetPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  }
  targetPath = targetPath.replace(/\/+/gu, "/");

  // Only allow safe relayer endpoints.
  if (
    targetPath !== "/health" &&
    targetPath !== "/api/exits" &&
    !/^\/api\/exits\/[0-9a-fA-F]{64}(\/land)?$/u.test(targetPath)
  ) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: false, error: "Unknown relayer endpoint." }));
    return;
  }

  // Forward optional `?signer=G...` query parameter for signer-scoped lookups
  const rawSigner = req.query?.signer;
  const signerParam = Array.isArray(rawSigner) ? rawSigner[0] : rawSigner;
  const querySuffix =
    typeof signerParam === "string" && /^G[A-Z2-7]{55}$/u.test(signerParam.trim())
      ? `?signer=${encodeURIComponent(signerParam.trim())}`
      : "";

  const targetUrl = `${upstreamBase}${targetPath}${querySuffix}`;

  const MAX_PROXY_BODY_BYTES = 32 * 1024;
  try {
    let bodyText: string | undefined;
    if (req.method !== "GET" && req.method !== "HEAD") {
      try {
        if (req.body !== undefined && req.body !== null) {
          bodyText =
            typeof req.body === "string" ? req.body : JSON.stringify(req.body);
          if (Buffer.byteLength(bodyText, "utf8") > MAX_PROXY_BODY_BYTES) {
            res.statusCode = 413;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: false, error: "Payload too large." }));
            return;
          }
        } else {
          let totalBytes = 0;
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
            totalBytes += buf.length;
            if (totalBytes > MAX_PROXY_BODY_BYTES) {
              res.statusCode = 413;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ ok: false, error: "Payload too large." }));
              return;
            }
            chunks.push(buf);
          }
          bodyText = Buffer.concat(chunks).toString("utf8");
        }
      } catch {
        res.statusCode = 400;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ ok: false, error: "Invalid JSON body." }));
        return;
      }
    }

    const upstreamHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };

    // Prefer platform-set single-value headers over spoofable leftmost X-Forwarded-For
    const xffParts = firstHeader(req.headers["x-forwarded-for"])
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const clientIp =
      firstHeader(req.headers["x-vercel-forwarded-for"])?.split(",")[0]?.trim() ||
      firstHeader(req.headers["x-real-ip"]) ||
      (xffParts && xffParts.length > 0 ? xffParts[xffParts.length - 1] : undefined) ||
      req.socket?.remoteAddress;
    if (clientIp) {
      upstreamHeaders["X-Real-IP"] = clientIp;
      upstreamHeaders["X-Forwarded-For"] = clientIp;
    }

    const proxySecret = process.env.POSTERN_PROXY_SECRET?.trim();
    if (proxySecret) {
      upstreamHeaders["X-Postern-Proxy-Secret"] = proxySecret;
    }

    const upstream = await fetch(targetUrl, {
      method: req.method ?? "GET",
      headers: upstreamHeaders,
      body: bodyText && bodyText.length > 0 ? bodyText : undefined,
      signal: AbortSignal.timeout(25_000),
    });

    const text = await upstream.text();
    res.statusCode = upstream.status;
    res.setHeader(
      "Content-Type",
      upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
    );
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) {
      res.setHeader("Retry-After", retryAfter);
    }
    res.setHeader("Cache-Control", "no-store");
    res.end(text);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        ok: false,
        error:
          err instanceof Error ? err.message : "Relayer upstream unreachable.",
      }),
    );
  }
}
