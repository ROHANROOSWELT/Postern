import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Same-origin HTTPS proxy on Vercel -> Azure VM Postern Relayer backend.
 * Reads `POSTERN_RELAYER_URL` strictly from Vercel environment variables
 * (zero hardcoded IPs in git; falls back cleanly to 503 when unset).
 */
export default async function handler(
  req: IncomingMessage & { query?: Record<string, string | string[]> },
  res: ServerResponse,
) {
  const upstreamBase = process.env.POSTERN_RELAYER_URL?.replace(/\/+$/u, "");
  if (!upstreamBase) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: false, error: "Cloud relayer not configured." }));
    return;
  }

  const rawPath = req.query?.path;
  const segments = Array.isArray(rawPath)
    ? rawPath
    : typeof rawPath === "string"
      ? [rawPath]
      : [];
  const targetPath = segments.length > 0 ? `/${segments.join("/")}` : "/health";
  const targetUrl = `${upstreamBase}${targetPath}`;

  try {
    let bodyText: string | undefined;
    if (req.method !== "GET" && req.method !== "HEAD") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      }
      bodyText = Buffer.concat(chunks).toString("utf8");
    }

    const upstream = await fetch(targetUrl, {
      method: req.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: bodyText && bodyText.length > 0 ? bodyText : undefined,
      signal: AbortSignal.timeout(25_000),
    });

    const text = await upstream.text();
    res.statusCode = upstream.status;
    res.setHeader(
      "Content-Type",
      upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
    );
    res.setHeader("Cache-Control", "no-store");
    res.end(text);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : "Relayer upstream unreachable.",
      }),
    );
  }
}
