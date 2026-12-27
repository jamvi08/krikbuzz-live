#!/usr/bin/env bash
# Builds the iPhone app for the App Store and uploads it to App Store Connect, where it shows up in
# TestFlight. Needs a Mac with Xcode and CocoaPods; .github/workflows/ios-release.yml runs it on one.
#
#   VERSION_NAME          X.Y.Z, as the App Store shows it
#   BUILD_NUMBER          has to rise with every upload
#   PROVISIONING_PROFILE  file of the App Store profile (.mobileprovision). Its certificate has to be
#                         in the keychain.
#   ASC_KEY_ID / ASC_ISSUER_ID / ASC_KEY_PATH   an App Store Connect API key, for the upload
#   UPLOAD                0 leaves the .ipa in app/dist/ios instead of uploading it (default: 1)
#
# It makes app/ios new. From sattle-tech/sattle: see LICENSE-sattle.
set -euo pipefail
cd "$(dirname "$0")/.."

die() { echo "error: $*" >&2; exit 1; }

for name in VERSION_NAME BUILD_NUMBER PROVISIONING_PROFILE ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH; do
  [ -n "${!name:-}" ] || die "set $name"
done
[[ "$VERSION_NAME" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "VERSION_NAME must be X.Y.Z, got '$VERSION_NAME'"
[[ "$BUILD_NUMBER" =~ ^[0-9]+$ ]] || die "BUILD_NUMBER must be a number, got '$BUILD_NUMBER'"
[ -f "$ASC_KEY_PATH" ] || die "no key file at $ASC_KEY_PATH"
BUNDLE_ID="$(node -p "require('./app.json').expo.ios.bundleIdentifier")"
OUT="$PWD/dist/ios"
WORK="$(mktemp -d)"
mkdir -p "$OUT"
# prebuild changes the scripts in package.json; put them back afterwards.
cp package.json "$WORK/package.json"
trap 'mv -f "$WORK/package.json" package.json; rm -rf "$WORK"' EXIT

# --- the profile says who signs, and for which app ------------------------------------------

security cms -D -i "$PROVISIONING_PROFILE" -o "$WORK/profile.plist"
from_profile() { plutil -extract "$1" raw "$WORK/profile.plist"; }
UUID="$(from_profile UUID)"
TEAM="$(from_profile TeamIdentifier.0)"
FOR="$(from_profile Entitlements.application-identifier)"
[ "$FOR" = "$TEAM.$BUNDLE_ID" ] || die "the profile is for $FOR, but the app is $TEAM.$BUNDLE_ID"
if from_profile ProvisionedDevices.0 > /dev/null 2>&1; then die 'this profile is for test devices: make one of the type App Store Connect'; fi
# Xcode 16 and later look for profiles here.
PROFILES="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$PROFILES"
cp "$PROVISIONING_PROFILE" "$PROFILES/$UUID.mobileprovision"

# --- build ----------------------------------------------------------------------------------

echo "Building v$VERSION_NAME ($BUILD_NUMBER)"
CI=1 npx expo prebuild --platform ios --clean
WORKSPACE="$(ls -d ios/*.xcworkspace)"
SCHEME="$(basename "$WORKSPACE" .xcworkspace)"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION_NAME" -c "Set :CFBundleVersion $BUILD_NUMBER" "ios/$SCHEME/Info.plist"

# KRIKBUZZ_* are read by the app alone: plugins/withIosReleaseSigning.js.
ARCHIVE="$OUT/krikbuzz-$VERSION_NAME-$BUILD_NUMBER.xcarchive"
xcodebuild archive -quiet \
  -workspace "$WORKSPACE" -scheme "$SCHEME" -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$ARCHIVE" -derivedDataPath "$WORK/DerivedData" \
  KRIKBUZZ_SIGN_STYLE=Manual 'KRIKBUZZ_SIGN_IDENTITY=Apple Distribution' "KRIKBUZZ_TEAM=$TEAM" "KRIKBUZZ_PROFILE=$UUID"

# --- upload ---------------------------------------------------------------------------------

[ "${UPLOAD:-1}" = 1 ] && DESTINATION=upload || DESTINATION=export
cat > "$WORK/options.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$DESTINATION</string>
  <key>teamID</key><string>$TEAM</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>Apple Distribution</string>
  <key>provisioningProfiles</key><dict><key>$BUNDLE_ID</key><string>$UUID</string></dict>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist "$WORK/options.plist" -exportPath "$WORK/export" \
  -authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID"

if [ "$DESTINATION" = upload ]; then
  echo "Uploaded v$VERSION_NAME ($BUILD_NUMBER). It shows up in TestFlight once Apple has processed it."
else
  mv "$WORK"/export/*.ipa "$OUT/"
  ls "$OUT"/*.ipa
fi
