#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createConnection } from "node:net";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RUNTIME_DIR = dirname(fileURLToPath(import.meta.url));
const DAEMON_FILE = join(RUNTIME_DIR, "remote-daemon.mjs");
const PASSWORD_FILE = join(RUNTIME_DIR, "passwords.local.json");
const SSH_CONFIG = join(homedir(), ".ssh", "config");
const LEGACY_STATE = join(RUNTIME_DIR, "..", ".remote-state.json");
const sessionId = sanitize(process.env.CODEX_THREAD_ID || process.env.CODEX_TASK_ID || "global");
const STATE_FILE = join(RUNTIME_DIR, `.remote-state-${sessionId}.json`);
const PIPE_NAME = `\\\\.\\pipe\\codex-remote-ssh-v3-${sanitize(userInfo().username)}`;
const MAX_REPLY_BYTES = 64 * 1024 * 1024;

function sanitize(value) {
  return String(value).replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 100);
}

function fail(message, code = 1) {
  process.stderr.write(`[remote] ERROR: ${message}\n`);
  process.exit(code);
}

function readPasswords() {
  if (!existsSync(PASSWORD_FILE)) return {};
  const parsed = JSON.parse(readFileSync(PASSWORD_FILE, "utf8"));
  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
    fail(`${PASSWORD_FILE} must contain a JSON object of alias/password pairs`);
  }
  return Object.fromEntries(
    Object.entries(parsed)
      .filter(([alias, password]) => alias && typeof password === "string" && password)
  );
}

function listAliases() {
  if (!existsSync(SSH_CONFIG)) fail(`SSH config not found: ${SSH_CONFIG}`);
  const aliases = [];
  const seen = new Set();
  for (const raw of readFileSync(SSH_CONFIG, "utf8").split(/\r?\n/)) {
    const match = raw.match(/^\s*Host\s+(.+?)\s*$/i);
    if (!match) continue;
    for (const alias of match[1].split(/\s+/)) {
      if (!alias || /[*?!]/.test(alias) || seen.has(alias)) continue;
      seen.add(alias);
      aliases.push(alias);
    }
  }
  return aliases;
}

function resolveWithOpenSSH(alias) {
  const result = spawnSync("ssh", ["-G", alias], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 10_000,
  });
  if (result.error) fail(`Unable to run ssh -G: ${result.error.message}`);
  if (result.status !== 0) fail((result.stderr || `ssh -G failed for ${alias}`).trim());
  const config = {};
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = line.match(/^(\S+)\s+(.*)$/);
    if (match && config[match[1].toLowerCase()] === undefined) {
      config[match[1].toLowerCase()] = match[2];
    }
  }
  return {
    alias,
    hostname: config.hostname || alias,
    port: Number.parseInt(config.port, 10) || 22,
    username: config.user || userInfo().username,
  };
}

function currentState() {
  if (!existsSync(STATE_FILE) && sessionId === "global" && existsSync(LEGACY_STATE)) {
    copyFileSync(LEGACY_STATE, STATE_FILE);
  }
  if (!existsSync(STATE_FILE)) return { host: "local", since: null, session: sessionId };
  return { ...JSON.parse(readFileSync(STATE_FILE, "utf8")), session: sessionId };
}

function setState(host) {
  const next = { host, since: new Date().toISOString(), session: sessionId };
  writeFileSync(STATE_FILE, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

function runNative(alias, command, stdin = null) {
  return new Promise((resolve, reject) => {
    const child = spawn("ssh", [
      "-o", "StrictHostKeyChecking=accept-new",
      "-o", "ConnectTimeout=10",
      "-o", "ServerAliveInterval=15",
      "-o", "ServerAliveCountMax=3",
      alias,
      command,
    ], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    let size = 0;
    const collect = (target) => (chunk) => {
      size += chunk.length;
      if (size > MAX_REPLY_BYTES) {
        child.kill();
        reject(new Error("Remote output exceeded 64 MiB"));
        return;
      }
      target.push(chunk);
    };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.on("error", reject);
    child.on("close", (code) => resolve({
      code: code ?? 1,
      stdout: Buffer.concat(stdout).toString("utf8"),
      stderr: Buffer.concat(stderr).toString("utf8"),
      transport: "native-openssh",
    }));
    if (stdin !== null) child.stdin.end(stdin);
    else child.stdin.end();
  });
}

function daemonRequest(payload, allowStart = true) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(PIPE_NAME);
    const chunks = [];
    let size = 0;
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify(payload)}\n`));
    socket.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_REPLY_BYTES) {
        socket.destroy();
        reject(new Error("Daemon reply exceeded 64 MiB"));
        return;
      }
      chunks.push(chunk);
    });
    socket.on("end", () => {
      try {
        resolve(JSON.parse(chunks.join("")));
      } catch (error) {
        reject(new Error(`Invalid daemon reply: ${error.message}`));
      }
    });
    socket.on("error", async (error) => {
      if (!allowStart || !["ENOENT", "ECONNREFUSED"].includes(error.code)) {
        reject(error);
        return;
      }
      try {
        startDaemon();
        await waitForDaemon();
        resolve(await daemonRequest(payload, false));
      } catch (startError) {
        reject(startError);
      }
    });
  });
}

function startDaemon() {
  if (!existsSync(DAEMON_FILE)) fail(`Daemon file not found: ${DAEMON_FILE}`);
  const child = spawn(process.execPath, [DAEMON_FILE], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
    cwd: RUNTIME_DIR,
  });
  child.unref();
}

async function waitForDaemon() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      await daemonRequest({ action: "ping" }, false);
      return;
    } catch {
      // Retry for up to three seconds.
    }
  }
  throw new Error("SSH daemon did not start within three seconds");
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function emit(result) {
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.code) process.exitCode = result.code;
}

async function execute(alias, command, stdin = null) {
  const passwords = readPasswords();
  if (!passwords[alias]) return runNative(alias, command, stdin);
  const resolved = resolveWithOpenSSH(alias);
  const response = await daemonRequest({
    action: "exec",
    alias,
    command,
    stdinBase64: stdin === null ? null : stdin.toString("base64"),
    connection: { ...resolved, password: passwords[alias] },
  });
  if (!response.ok) throw new Error(response.error);
  return response.result;
}

async function main() {
  const [command, alias, ...rest] = process.argv.slice(2);
  if (command === "state") {
    if (!alias) return console.log(JSON.stringify(currentState()));
    if (!["local", "none"].includes(alias) && !listAliases().includes(alias)) {
      fail(`Unknown SSH host: ${alias}`);
    }
    return console.log(JSON.stringify(setState(alias === "none" ? "local" : alias)));
  }
  if (command === "list") {
    const passwords = readPasswords();
    console.log("Available SSH hosts:\n");
    for (const host of listAliases()) {
      const cfg = resolveWithOpenSSH(host);
      const auth = passwords[host] ? "password-pooled" : "native-openssh";
      console.log(`  ${host.padEnd(20)} -> ${cfg.username}@${cfg.hostname}:${cfg.port} [${auth}]`);
    }
    return;
  }
  if (command === "status") {
    let daemon;
    try {
      daemon = await daemonRequest({ action: "status" }, false);
    } catch {
      daemon = { ok: true, running: false, connections: [] };
    }
    console.log(JSON.stringify({ state: currentState(), daemon }, null, 2));
    return;
  }
  if (command === "stop") {
    try {
      console.log(JSON.stringify(await daemonRequest({ action: "shutdown" }, false)));
    } catch {
      console.log(JSON.stringify({ ok: true, running: false }));
    }
    return;
  }
  if (command === "test") {
    if (!alias) fail("Usage: remote.mjs test <host>");
    emit(await execute(alias, "printf 'OK\\n'; uname -a; pwd"));
    return;
  }
  if (command === "exec" || command === "pipe") {
    const remoteCommand = rest.join(" ");
    if (!alias || !remoteCommand) fail(`Usage: remote.mjs ${command} <host> <command>`);
    const stdin = command === "pipe" ? await readStdin() : null;
    emit(await execute(alias, remoteCommand, stdin));
    return;
  }
  fail("Usage: remote.mjs <list|state|status|exec|pipe|test|stop>");
}

main().catch((error) => fail(error.message || String(error)));
