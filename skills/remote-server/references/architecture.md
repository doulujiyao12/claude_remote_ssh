# Remote Server v3 Architecture

## Transport selection

- If `passwords.local.json` contains the host alias, the CLI asks the local
  daemon for a persistent `ssh2` connection.
- Otherwise, the CLI invokes native OpenSSH with an argument array. This
  preserves ProxyJump, ProxyCommand, SSH Agent, certificate, and key
  configuration.

On Linux, the daemon path is not available: the daemon listens on a Windows
Named Pipe, and no Unix-socket transport is implemented yet. Key-based hosts
(which is the common case on Linux) route through native OpenSSH and work
unchanged. Password pooling is therefore a Windows-only feature in v3.

## Daemon

The daemon listens on a per-Windows-user named pipe. The CLI starts it on
demand. Each password host owns one SSH connection and may open concurrent exec
channels. Keepalives run every 15 seconds; three missed replies close the
connection. Connections are recreated on the next request and expire after five
idle minutes.

Use `remote.mjs status` to inspect connections and `remote.mjs stop` to close
the daemon.

## Host verification

Password connections compare the presented raw server key with plain entries
in `~/.ssh/known_hosts`. Hashed known-host entries are not currently supported.
Establish and verify a native SSH connection first when a host is missing.

## State

If `CODEX_THREAD_ID` or `CODEX_TASK_ID` exists, state is isolated by that ID.
Otherwise state uses `.remote-state-global.json`. On first use, the legacy
parent-directory `.remote-state.json` is migrated into the global state file.

## Limits

- Each request or response is limited to 64 MiB.
- Output is returned when a command completes; live streaming is not yet part
  of the named-pipe protocol.
- Native OpenSSH connection reuse depends on the installed client and the
  user's SSH configuration.
