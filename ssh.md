---
description: "Connect to a remote SSH server. Usage: /ssh <alias> or /ssh local."
allowed-tools: Bash(node "{{INSTALL_DIR}}/remote.mjs":*)
---

Read `$ARGUMENTS` as an SSH alias.

1. If no alias is present, run:
   `node "{{INSTALL_DIR}}/remote.mjs" list`
2. Before changing state, confirm the alias exists in the list.
3. Run:
   `node "{{INSTALL_DIR}}/remote.mjs" state <alias>`
4. For a remote alias, run:
   `node "{{INSTALL_DIR}}/remote.mjs" test <alias>`
5. Report the resulting state and test outcome without exposing credentials.

Use `local` to return to local execution.
