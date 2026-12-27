// Stands in for @expo/ui (see metro.config.js). Whatever the router takes from it does nothing.
module.exports = new Proxy({}, { get: () => () => null });
