#!/usr/bin/env bash
# ============================================
# Claude Remote SSH — Installer (Linux / Ubuntu)
# ============================================
# Run from the repo root:
#   bash install.sh            → install to ~/.tclaude
#   bash install.sh --claude   → install to ~/.claude (vanilla Claude Code)
# ============================================
set -e

if [ "$1" = "--claude" ]; then
  CONFIG_DIR="$HOME/.claude"
  BRAND="Claude Code"
else
  CONFIG_DIR="$HOME/.tclaude"
  BRAND="tclaude"
fi

INSTALL_DIR="$( cd "$( dirname "$0" )" && pwd )"

echo "============================================"
echo " Claude Remote SSH — Installer"
echo "============================================"
echo ""
echo " Install target: $BRAND ($CONFIG_DIR)"
echo " Script dir:    $INSTALL_DIR"
echo ""

# ─── Prerequisites ──────────────────────────────────────────────
command -v node >/dev/null 2>&1 || { echo "❌ Node.js is required but not found. Install it first."; exit 1; }
command -v ssh  >/dev/null 2>&1 || { echo "❌ OpenSSH client is required but not found. Install it first."; exit 1; }

# ─── SSH config ─────────────────────────────────────────────────
if [ ! -f "$HOME/.ssh/config" ]; then
  echo "⚠️  WARNING: ~/.ssh/config not found!"
  echo "   This skill requires an SSH config file to work."
  echo "   Copy the example: cp SSH_CONFIG.example ~/.ssh/config"
  echo "   Then edit it with your real server details."
  echo ""
fi

# ─── Install npm deps ──────────────────────────────────────────
echo "📦 Installing npm dependencies..."
cd "$INSTALL_DIR"
npm install --silent 2>&1 || { echo "❌ npm install failed."; exit 1; }
echo "   Done."
echo ""

# ─── Create directories ────────────────────────────────────────
mkdir -p "$CONFIG_DIR/commands"
mkdir -p "$CONFIG_DIR/skills/remote-server/references"
mkdir -p "$CONFIG_DIR/skills/remote-server/agents"

# ─── Patch {{INSTALL_DIR}} placeholder ──────────────────────────
echo "🔧 Patching files with install path: $INSTALL_DIR"

sed "s|{{INSTALL_DIR}}|$INSTALL_DIR|g" \
  "$INSTALL_DIR/skills/remote-server/SKILL.md" \
  > "$CONFIG_DIR/skills/remote-server/SKILL.md"

sed "s|{{INSTALL_DIR}}|$INSTALL_DIR|g" \
  "$INSTALL_DIR/ssh.md" \
  > "$CONFIG_DIR/commands/ssh.md"

cp "$INSTALL_DIR/skills/remote-server/references/architecture.md" \
   "$CONFIG_DIR/skills/remote-server/references/architecture.md"

cp "$INSTALL_DIR/skills/remote-server/agents/openai.yaml" \
   "$CONFIG_DIR/skills/remote-server/agents/openai.yaml"

echo "   Done."
echo ""

# ─── Done ──────────────────────────────────────────────────────
echo "============================================"
echo " ✅ Installation complete!"
echo "============================================"
echo ""
echo " Files installed:"
echo "   $CONFIG_DIR/commands/ssh.md"
echo "   $CONFIG_DIR/skills/remote-server/SKILL.md"
echo "   $CONFIG_DIR/skills/remote-server/references/architecture.md"
echo "   $CONFIG_DIR/skills/remote-server/agents/openai.yaml"
echo ""
echo " Script location:"
echo "   $INSTALL_DIR/remote.mjs"
echo ""
echo " Restart $BRAND, then try: /ssh <your-host>"
echo ""
