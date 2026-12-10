#!/usr/bin/env sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
REPO_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)"
OUT_DIR="$REPO_ROOT/build/mac"
SRC_FILE="$SCRIPT_DIR/main.swift"

mkdir -p "$OUT_DIR"

ARM64_BIN="$OUT_DIR/drt-hook-arm64"
X64_BIN="$OUT_DIR/drt-hook-x86_64"
UNIVERSAL_BIN="$OUT_DIR/drt-hook"

swiftc -O -target arm64-apple-macosx13.0 "$SRC_FILE" -o "$ARM64_BIN"
swiftc -O -target x86_64-apple-macosx13.0 "$SRC_FILE" -o "$X64_BIN"

lipo -create -output "$UNIVERSAL_BIN" "$ARM64_BIN" "$X64_BIN"
rm -f "$ARM64_BIN" "$X64_BIN"
chmod +x "$UNIVERSAL_BIN"

echo "[OK] Built universal macOS hook helper: $UNIVERSAL_BIN"
