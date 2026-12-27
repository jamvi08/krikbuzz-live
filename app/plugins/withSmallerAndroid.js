// Leaves out of the Android app what it does not use: the libraries for GIF and WebP pictures, and
// the translations of Android's own texts into a hundred languages, because this app speaks English.
const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

const OFF = ['expo.gif.enabled', 'expo.webp.enabled'];

module.exports = (config) => {
  config = withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter((item) => item.type !== 'property' || !OFF.includes(item.key));
    for (const key of OFF) cfg.modResults.push({ type: 'property', key, value: 'false' });
    return cfg;
  });
  return withAppBuildGradle(config, (cfg) => {
    const gradle = cfg.modResults.contents;
    if (gradle.includes('localeFilters')) return cfg;
    if (!/^android \{$/m.test(gradle)) throw new Error('withSmallerAndroid: could not find "android {" in app/build.gradle');
    cfg.modResults.contents = gradle.replace(/^android \{$/m, `android {\n    androidResources {\n        localeFilters += ["en"]\n    }`);
    return cfg;
  });
};
