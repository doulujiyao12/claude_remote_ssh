---
name: remote-server
description: "Execute commands and file operations on remote Linux servers from Codex on Windows over SSH. Use when the user asks to connect to an SSH host, switch local or remote mode, inspect or edit remote files, run remote commands, diagnose SSH connectivity, or manage the persistent SSH connection pool."
---

# Remote Server

Use the runtime at `{{INSTALL_DIR}}`.

## Start every triggered turn

Read state first:

```powershell
node "{{INSTALL_DIR}}\remote.mjs" state
```

If the host is `local`, use local tools unless the user asks to connect. If a
remote host is active, route shell and file operations through `remote.mjs`.
Never expose passwords from `passwords.local.json`.

## Commands

```powershell
node "{{INSTALL_DIR}}\remote.mjs" list
node "{{INSTALL_DIR}}\remote.mjs" state [<host>|local]
node "{{INSTALL_DIR}}\remote.mjs" status
node "{{INSTALL_DIR}}\remote.mjs" test <host>
node "{{INSTALL_DIR}}\remote.mjs" exec <host> "<command>"
node "{{INSTALL_DIR}}\remote.mjs" pipe <host> "<command>"
node "{{INSTALL_DIR}}\remote.mjs" stop
```

Password-backed hosts use a persistent `ssh2` pool with keepalives, concurrent
channels, reconnection on the next request, and idle cleanup. Other hosts use
native OpenSSH to preserve ProxyJump, ProxyCommand, SSH Agent, certificates,
and user SSH configuration.

## Workflow

1. Verify a requested alias with `list`.
2. Set it with `state <host>`.
3. Run `test <host>`.
4. Use Linux commands through `exec` for remote reads, searches, listings, and
   tests. Chain `cd` and dependent commands in one call.
5. For text writes, pipe a local temporary file and verify the remote result.
6. Use native `scp` or `sftp` for binary files.
7. Use `status` when diagnosing persistence or performance.
8. Run `stop` only when the user requests connection shutdown or daemon
   troubleshooting.

## Safety

- Password hosts require a matching plain entry in
  `%USERPROFILE%\.ssh\known_hosts`.
- Never print passwords, private keys, credential files, or credential-bearing
  command lines.
- Avoid interactive commands and password-prompting `sudo`.
- Treat remote changes as real external mutations and keep them within the
  user's requested scope.
- Verify every material write.

Read [references/architecture.md](references/architecture.md) only when
debugging daemon startup, authentication, pooling, IPC, or state behavior.
