#!/bin/bash
set -eu

script_dir="$(cd "$(dirname "$0")" && pwd)"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
app="$scratch/SEIKO Printer Discovery.app"
mkdir -p "$app/Contents/MacOS"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.seikotailors.printerdiscovery</string>
  <key>CFBundleName</key><string>SEIKO Printer Discovery</string>
  <key>CFBundleExecutable</key><string>discover-pixra</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>NSBluetoothAlwaysUsageDescription</key><string>Discover the nearby Pixra printer and inspect its Bluetooth service metadata.</string>
</dict></plist>
PLIST

xcrun swiftc -module-cache-path "$scratch/module-cache" "$script_dir/discover-pixra.swift" -o "$app/Contents/MacOS/discover-pixra"
"$app/Contents/MacOS/discover-pixra"
