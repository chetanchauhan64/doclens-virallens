import { createServer } from "node:http";
import { isIP } from "node:net";
import next from "next";

const host = process.env.WEB_HOST ?? "0.0.0.0";
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid web listening port.");

function normalizedIp(value: string | undefined) {
  const ip = value?.replace(/^::ffff:/i, "");
  return ip && isIP(ip) ? ip : undefined;
}

const trustedEdge = new Set((process.env.TRUSTED_EDGE_IPS ?? "").split(",").map((entry) => entry.trim()).filter(Boolean));
if ([...trustedEdge].some((ip) => !normalizedIp(ip) || normalizedIp(ip) !== ip)) {
  throw new Error("TRUSTED_EDGE_IPS must contain specific IPv4 or IPv6 addresses.");
}

const dev = process.argv.includes("--dev");
const server = createServer((req, res) => {
  const peer = normalizedIp(req.socket.remoteAddress);
  const fromEdge = typeof req.headers["x-real-ip"] === "string" ? normalizedIp(req.headers["x-real-ip"]) : undefined;
  const client = peer && trustedEdge.has(peer) && fromEdge ? fromEdge : peer;
  delete req.headers["x-doclens-client-ip"];
  delete req.headers["x-forwarded-for"];
  delete req.headers["x-real-ip"];
  if (client) req.headers["x-doclens-client-ip"] = client;
  void handle(req, res).catch(() => {
    if (res.headersSent) res.destroy();
    else res.writeHead(500, { "Cache-Control": "no-store" }).end("The web service could not finish this request.");
  });
});
server.requestTimeout = 90000;

const app = next({ dev, hostname: host, port, httpServer: server });
await app.prepare();
const handle = app.getRequestHandler();
server.listen(port, host, () => console.log("DocLens web listening on port " + port));
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => {
  server.close(() => { void app.close().finally(() => process.exit(0)); });
});
