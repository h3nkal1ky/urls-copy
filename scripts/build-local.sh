#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."
root="$PWD"
mkdir -p build
if [[ -e build/URLsCopy.app || -L build/URLsCopy.app ]]; then
    echo 'Уберите предыдущую сборку из build/URLsCopy.app и запустите скрипт повторно.' >&2
    exit 1
fi

staging=$(mktemp -d "$root/build/.stage.XXXXXX")
trap 'rm -rf -- "$staging"' EXIT
app="$staging/URLsCopy.app"
extension="$app/Contents/PlugIns/URLsCopyExtension.appex"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" \
    "$extension/Contents/MacOS" "$extension/Contents/Resources"

cp App/Info.plist "$app/Contents/Info.plist"
cp App/Icon.icns "$app/Contents/Resources/"
cp Extension/Info.plist "$extension/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleIdentifier org.urlscopy.app' "$app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleIdentifier org.urlscopy.app.extension' "$extension/Contents/Info.plist"
cp -R Extension/Resources/. "$extension/Contents/Resources/"

target="$(uname -m)-apple-macos15.4"
xcrun swiftc -parse-as-library -O -target "$target" -module-name URLsCopy \
    -o "$app/Contents/MacOS/URLsCopy" App/URLsCopyApp.swift
xcrun swiftc -parse-as-library -O -application-extension -target "$target" \
    -application-extension -module-name URLsCopyExtension -Xlinker -e -Xlinker _NSExtensionMain \
    -o "$extension/Contents/MacOS/URLsCopyExtension" Extension/SafariWebExtensionHandler.swift

codesign --force --sign - --entitlements Extension/Sandbox.entitlements "$extension"
codesign --force --sign - --entitlements Extension/Sandbox.entitlements "$app"
codesign --verify --strict --deep "$app"
mv "$app" "$root/build/URLsCopy.app"
printf '%s\n' "$root/build/URLsCopy.app"
