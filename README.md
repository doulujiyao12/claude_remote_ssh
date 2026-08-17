# Remote SSH Skill v3 — Linux / Ubuntu (Claude Code)

Route Claude Code command and file operations to remote Linux hosts over SSH.
Version 3 keeps password-authenticated SSH connections alive in a local
connection pool, while preserving native OpenSSH for key, agent, certificate,
ProxyJump, and ProxyCommand configurations.

> **This branch (`claude_ubuntu_v3`)** is the Linux / Ubuntu adaptation for
> vanilla Claude Code. Key-based hosts route through native OpenSSH and work
> unchanged. The persistent `ssh2` password pool uses a Windows Named Pipe and
> is therefore Windows-only. See the `codex_remotessh_v3` branch for the
> Windows / Codex version.

## Install (Linux / Ubuntu)

```bash
git clone --branch claude_ubuntu_v3 \
  https://github.com/doulujiyao12/claude_remote_ssh.git
cd claude_remote_ssh
npm install
bash install.sh --claude   # installs to ~/.claude (vanilla Claude Code)
```

Configure `~/.ssh/config` (see below), restart Claude Code, and use
`/ssh <alias>` or the `remote-server` skill.

---

## Highlights

- Persistent `ssh2` connection pool for password-backed hosts
- Windows Named Pipe IPC between the CLI and background daemon
- 15-second keepalives, three-miss disconnect detection, and reconnect on the
  next request
- Concurrent SSH exec channels on a reused connection
- Five-minute idle connection cleanup
- Native OpenSSH fallback with argument-safe `spawn()`
- Host configuration resolved through `ssh -G`
- Password-host key verification against `~/.ssh/known_hosts`
- Per-Codex-task state when `CODEX_THREAD_ID` or `CODEX_TASK_ID` is available
- Binary-safe CLI input transport; use `scp` or `sftp` for binary files from
  PowerShell

## Architecture

```text
Codex
  |
  +-- remote.mjs
        |
        +-- password alias --> Windows Named Pipe --> remote-daemon.mjs
        |                                      --> persistent ssh2 Client
        |
        +-- other alias ----> native ssh.exe
```

An alias is considered password-backed only when it has a matching entry in
`passwords.local.json`. All other aliases use native OpenSSH, regardless of whether
`IdentityFile` appears explicitly in the SSH config.

## Requirements

- Windows 10/11
- Node.js 18 or newer
- Windows OpenSSH Client (`ssh.exe`)
- A valid `%USERPROFILE%\.ssh\config`
- npm

## Install (Windows / Codex)

Clone this branch and install dependencies:

```powershell
git clone --branch codex_remotessh_v3 `
  https://github.com/doulujiyao12/claude_remote_ssh.git
Set-Location .\claude_remote_ssh
npm install
```

Install the Codex Skill:

```powershell
.\install-codex.ps1
```

The installer:

1. Resolves the current repository directory.
2. Copies `skills\remote-server` to
   `%USERPROFILE%\.codex\skills\remote-server`.
3. Replaces `{{INSTALL_DIR}}` with the cloned repository path.
4. Writes UTF-8 without BOM so Codex can parse the Skill frontmatter.

Completely exit Codex, restart it, and create a new task. Invoke the Skill with
`$remote-server` or use `/ssh <alias>`.

## Configure SSH hosts

Create or update `%USERPROFILE%\.ssh\config`:

```sshconfig
Host example-key
    HostName server.example.com
    User devuser
    Port 22
    IdentityFile ~/.ssh/id_ed25519

Host example-password
    HostName password.example.com
    User devuser
    Port 22
```

Use `SSH_CONFIG.example` as a longer template. Do not commit your real SSH
config.

### Password authentication

Create `passwords.local.json` in the repository root:

```json
{
  "example-password": "replace-with-your-password"
}
```

The file is ignored by Git. Never commit it or share it.

Before using a password host, verify its key once with native OpenSSH:

```powershell
ssh example-password
```

Confirm the fingerprint through a trusted channel. v3 then compares the
server's raw key with a plain entry in `%USERPROFILE%\.ssh\known_hosts`.
Hashed known-host entries are not currently supported by the `ssh2` path.

## Usage

```powershell
$remote = Join-Path $PWD "remote.mjs"

# Discover hosts and inspect state
node $remote list
node $remote state
node $remote status

# Select a host or return to local mode
node $remote state example-password
node $remote state local

# Test and execute
node $remote test example-password
node $remote exec example-password "uname -a"
node $remote exec example-password "cd /srv/app && git status --short"

# Send text through stdin
"hello" | node $remote pipe example-password "cat > /tmp/hello.txt"

# Close pooled password connections
node $remote stop
```

## Connection lifecycle

- The daemon starts on demand.
- One `ssh2 Client` is kept per password-backed alias.
- Each command opens a new channel on the existing connection.
- Keepalives run every 15 seconds.
- A dead connection is removed; the next command establishes a new one.
- Connections close after five idle minutes.
- `status` reports the daemon and pool without exposing passwords.
- `stop` closes every pooled connection and terminates the daemon.

## State behavior

When Codex provides `CODEX_THREAD_ID` or `CODEX_TASK_ID`, v3 stores state in a
task-specific `.remote-state-<id>.json`. Otherwise it uses
`.remote-state-global.json`.

On first global use, the old parent-directory `.remote-state.json` is migrated
for compatibility with v2.

## Security

- Never commit `passwords.local.json`, private keys, state, logs, or real SSH config.
- Passwords are read locally and sent only through a per-user local Named Pipe
  to the daemon.
- Password-host server keys must match `known_hosts`.
- Native OpenSSH uses `StrictHostKeyChecking=accept-new`; verify new host
  fingerprints through a trusted channel.
- Remote commands are real external actions. Review destructive commands
  before execution.
- The protocol limits each request and response to 64 MiB.

For stronger secret storage, replace the workbook reader with Windows
Credential Manager or another OS-backed secret store.

## Troubleshooting

### Daemon does not start

```powershell
node .\remote.mjs status
Get-Content .\.remote-daemon.err.log
```

Run syntax checks:

```powershell
node --check .\remote.mjs
node --check .\remote-daemon.mjs
```

### Password host reports no known-host entry

Connect once with native `ssh <alias>`, independently verify the fingerprint,
and ensure the resulting `known_hosts` entry is not hashed.

### Native key host is not pooled

The built-in pool intentionally covers the `ssh2` password path. Native
OpenSSH may reuse connections when the installed client supports and is
configured for `ControlMaster`/`ControlPersist`; support varies on Windows.

### Close stale connections

```powershell
node .\remote.mjs stop
```

## Repository layout

```text
.
├── remote.mjs
├── remote-daemon.mjs
├── install-codex.ps1
├── package.json
├── SSH_CONFIG.example
├── ssh.md
└── skills/
    └── remote-server/
        ├── SKILL.md
        ├── agents/openai.yaml
        └── references/architecture.md
```

## License

MIT
