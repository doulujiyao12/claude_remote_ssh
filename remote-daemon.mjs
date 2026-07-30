#!/usr/bin/env node
import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { Client } from "ssh2";

const PIPE_NAME = `\\\\.\\pipe\\codex-remote-ssh-v3-${sanitize(userInfo().username)}`;
const KNOWN_HOSTS = join(homedir(), ".ssh", "known_hosts");
const IDLE_MS = Number.parseInt(process.env.REMOTE_SSH_IDLE_MS || "", 10) || 5 * 60_000;
const MAX_REQUEST_BYTES = 64 * 1024 * 1024;
const pool = new Map();
let shuttingDown = false;

function sanitize(value) {
  return String(value).replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 100);
}

function knownHostKeys(hostname, port) {
  if (!existsSync(KNOWN_HOSTS)) return [];
  const candidates = new Set([hostname, `[${hostname}]:${port}`]);
  const keys = [];
  for (const raw of readFileSync(KNOWN_HOSTS, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("@")) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 3 || parts[0].startsWith("|1|")) continue;
    if (!parts[0].split(",").some((host) => candidates.has(host))) continue;
    try {
      keys.push(Buffer.from(parts[2], "base64"));
    } catch {
      // Ignore malformed known_hosts lines.
    }
  }
  return keys;
}

function createVerifier(hostname, port) {
  const trusted = knownHostKeys(hostname, port);
  if (!trusted.length) {
    throw new Error(
      `No plain known_hosts entry for ${hostname}:${port}. ` +
      `Connect once with native ssh to verify and save the host key.`
    );
  }
  return (presented) => trusted.some(
    (expected) => expected.length === presented.length && timingSafeEqual(expected, presented)
  );
}

function removeConnection(alias, client) {
  const current = pool.get(alias);
  if (current?.client === client) pool.delete(alias);
}

function connect(alias, cfg) {
  const existing = pool.get(alias);
  if (existing && existing.ready && !existing.closed) {
    existing.lastUsed = Date.now();
    return Promise.resolve(existing);
  }
  if (existing?.connecting) return existing.connecting;

  const client = new Client();
  const record = {
    alias,
    client,
    ready: false,
    closed: false,
    lastUsed: Date.now(),
    endpoint: `${cfg.username}@${cfg.hostname}:${cfg.port}`,
  };
  pool.set(alias, record);
  record.connecting = new Promise((resolve, reject) => {
    const fail = (error) => {
      record.closed = true;
      removeConnection(alias, client);
      reject(error);
    };
    client.once("ready", () => {
      record.ready = true;
      record.connecting = null;
      record.lastUsed = Date.now();
      resolve(record);
    });
    client.once("error", fail);
    client.on("end", () => {
      record.closed = true;
      removeConnection(alias, client);
    });
    client.on("close", () => {
      record.closed = true;
      removeConnection(alias, client);
    });
    let hostVerifier;
    try {
      hostVerifier = createVerifier(cfg.hostname, cfg.port);
    } catch (error) {
      fail(error);
      return;
    }
    client.connect({
      host: cfg.hostname,
      port: cfg.port,
      username: cfg.username,
      password: cfg.password,
      readyTimeout: 15_000,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 3,
      hostVerifier,
    });
  });
  return record.connecting;
}

async function execute(request) {
  const record = await connect(request.alias, request.connection);
  record.lastUsed = Date.now();
  return new Promise((resolve, reject) => {
    record.client.exec(request.command, (error, stream) => {
      if (error) {
        removeConnection(request.alias, record.client);
        reject(error);
        return;
      }
      const stdout = [];
      const stderr = [];
      let total = 0;
      const collect = (target) => (chunk) => {
        total += chunk.length;
        if (total > MAX_REQUEST_BYTES) {
          stream.close();
          reject(new Error("Remote output exceeded 64 MiB"));
          return;
        }
        target.push(chunk);
      };
      stream.on("data", collect(stdout));
      stream.stderr.on("data", collect(stderr));
      stream.on("error", reject);
      stream.on("close", (code) => {
        record.lastUsed = Date.now();
        resolve({
          code: code ?? 1,
          stdout: Buffer.concat(stdout).toString("utf8"),
          stderr: Buffer.concat(stderr).toString("utf8"),
          transport: "ssh2-pool",
        });
      });
      if (request.stdinBase64 !== null) {
        stream.end(Buffer.from(request.stdinBase64, "base64"));
      } else {
        stream.end();
      }
    });
  });
}

async function handle(request) {
  if (request.action === "ping") return { ok: true, running: true };
  if (request.action === "status") {
    return {
      ok: true,
      running: true,
      connections: [...pool.values()].map((item) => ({
        alias: item.alias,
        endpoint: item.endpoint,
        ready: item.ready,
        idleMs: Date.now() - item.lastUsed,
      })),
    };
  }
  if (request.action === "shutdown") {
    shuttingDown = true;
    for (const item of pool.values()) item.client.end();
    setTimeout(() => process.exit(0), 50).unref();
    return { ok: true, running: false };
  }
  if (request.action === "exec") return { ok: true, result: await execute(request) };
  throw new Error(`Unknown daemon action: ${request.action}`);
}

const server = createServer((socket) => {
  let buffer = "";
  let size = 0;
  let handled = false;
  socket.setEncoding("utf8");
  socket.on("error", () => {});
  socket.on("data", async (chunk) => {
    if (handled) return;
    size += Buffer.byteLength(chunk);
    if (size > MAX_REQUEST_BYTES) {
      handled = true;
      socket.end(JSON.stringify({ ok: false, error: "Request exceeded 64 MiB" }));
      return;
    }
    buffer += chunk;
    const newline = buffer.indexOf("\n");
    if (newline < 0) return;
    handled = true;
    try {
      const request = JSON.parse(buffer.slice(0, newline).trim());
      socket.end(JSON.stringify(await handle(request)));
    } catch (error) {
      socket.end(JSON.stringify({ ok: false, error: error.message || String(error) }));
    }
  });
});

server.on("error", (error) => {
  process.stderr.write(`[remote-daemon] ${error.stack || error}\n`);
  process.exit(1);
});

server.listen(PIPE_NAME);

setInterval(() => {
  const now = Date.now();
  for (const [alias, item] of pool) {
    if (now - item.lastUsed > IDLE_MS) {
      pool.delete(alias);
      item.client.end();
    }
  }
  if (shuttingDown) process.exit(0);
}, 30_000).unref();
