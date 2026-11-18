// Expo's default config already understands Bun workspaces (it watches the
// monorepo root and resolves `@ipc/contracts` from packages/). Nothing to add.
const { getDefaultConfig } = require('expo/metro-config');

module.exports = getDefaultConfig(__dirname);
