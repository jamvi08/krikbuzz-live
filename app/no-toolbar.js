// Stands in for @expo/ui and expo-symbols (see metro.config.js). Whatever the router takes from it does nothing.
module.exports = new Proxy({}, { get: () => () => null });
