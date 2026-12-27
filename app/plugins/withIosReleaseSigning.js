// `expo prebuild` makes the ios folder new every time, so the signing cannot be written into it by
// hand. This lets scripts/ios-release.sh give it to xcodebuild as KRIKBUZZ_*. Only the app itself
// reads those: the usual names (CODE_SIGN_STYLE and so on) would reach every library too, and a
// library with a provisioning profile stops the build.
// From sattle-tech/sattle: see scripts/LICENSE-sattle.
const { IOSConfig, withXcodeProject } = require('expo/config-plugins');

const SETTINGS = {
  CODE_SIGN_STYLE: '"$(KRIKBUZZ_SIGN_STYLE:default=Automatic)"',
  CODE_SIGN_IDENTITY: '"$(KRIKBUZZ_SIGN_IDENTITY:default=Apple Development)"',
  DEVELOPMENT_TEAM: '"$(KRIKBUZZ_TEAM)"',
  PROVISIONING_PROFILE_SPECIFIER: '"$(KRIKBUZZ_PROFILE)"',
};

module.exports = (config) =>
  withXcodeProject(config, (cfg) => {
    const project = cfg.modResults;
    const { target } = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName: cfg.modRequest.projectName });
    const release = IOSConfig.XcodeUtils.getBuildConfigurationsForListId(project, target.buildConfigurationList).filter(
      ([, { name }]) => name === 'Release',
    );
    if (!release.length) throw new Error('withIosReleaseSigning: the app has no Release configuration');
    for (const [, { buildSettings }] of release) Object.assign(buildSettings, SETTINGS);
    return cfg;
  });
