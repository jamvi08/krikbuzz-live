const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The website's own rules (types, scoring, live, moments, calls and the drawings) are imported
// from ../web/src as @web/*. Whatever they need, React above all, has to come from this app and
// never from the website's node_modules.
const web = path.resolve(__dirname, '../web/src');
config.watchFolders = [web];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];
const own = path.join(__dirname, 'package.json');
config.resolver.resolveRequest = (context, name, platform) => {
  // Only for the native toolbars of the router, which this app does not have. They would bring all of
  // Jetpack Compose, and a font of 1 MB with thousands of symbols.
  if (name.startsWith('@expo/ui') || name === 'expo-symbols') return { type: 'sourceFile', filePath: path.join(__dirname, 'no-toolbar.js') };
  const fromWeb = context.originModulePath.startsWith(web + path.sep);
  // The rules of the games ask the server through the session. Here that is this app's own.
  if (fromWeb && name === './session.ts') return { type: 'sourceFile', filePath: path.join(__dirname, 'src/account/account.ts') };
  if (fromWeb && !name.startsWith('.')) return context.resolveRequest({ ...context, originModulePath: own }, name, platform);
  return context.resolveRequest(context, name, platform);
};

module.exports = config;
