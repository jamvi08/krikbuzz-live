// `expo prebuild` makes the android folder new every time, so the store's key and the version cannot
// be written into it by hand. This puts them into app/build.gradle as Gradle properties:
//
//   -PKRIKBUZZ_STORE_FILE / _STORE_PASSWORD / _KEY_ALIAS / _KEY_PASSWORD   the key for Google Play
//   -PKRIKBUZZ_VERSION_CODE / _VERSION_NAME                                the version
//
// Without them a build is signed with the debug key and has the version of app.json, as always.
// From sattle-tech/sattle: see scripts/LICENSE-sattle.
const { withAppBuildGradle } = require('expo/config-plugins');

function patch(gradle, pattern, replacement, what) {
  // Missing it silently would send out an app signed with the debug key.
  if (!pattern.test(gradle)) throw new Error(`withAndroidReleaseSigning: could not find ${what} in app/build.gradle`);
  return gradle.replace(pattern, replacement);
}

module.exports = (config) =>
  withAppBuildGradle(config, (cfg) => {
    let gradle = cfg.modResults.contents;
    if (gradle.includes('KRIKBUZZ_STORE_FILE')) return cfg;
    gradle = patch(gradle, /versionCode (\d+)/, "versionCode((findProperty('KRIKBUZZ_VERSION_CODE') ?: '$1').toInteger())", 'versionCode');
    gradle = patch(gradle, /versionName "([^"]*)"/, `versionName(findProperty('KRIKBUZZ_VERSION_NAME') ?: "$1")`, 'versionName');
    gradle = patch(
      gradle,
      /signingConfigs \{\n(\s*)debug \{/,
      `signingConfigs {
$1release {
$1    if (findProperty('KRIKBUZZ_STORE_FILE')) {
$1        storeFile file(findProperty('KRIKBUZZ_STORE_FILE'))
$1        storePassword findProperty('KRIKBUZZ_STORE_PASSWORD')
$1        keyAlias findProperty('KRIKBUZZ_KEY_ALIAS')
$1        keyPassword findProperty('KRIKBUZZ_KEY_PASSWORD')
$1    }
$1}
$1debug {`,
      'signingConfigs.debug',
    );
    gradle = patch(
      gradle,
      /(release \{[^}]*?)signingConfig signingConfigs\.debug/,
      "$1signingConfig findProperty('KRIKBUZZ_STORE_FILE') ? signingConfigs.release : signingConfigs.debug",
      'the signing of the release build',
    );
    cfg.modResults.contents = gradle;
    return cfg;
  });
