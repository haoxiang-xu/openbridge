#!/usr/bin/env node
// Production web build of the renderer (react-scripts build into build/).

const path = require("path");
const { spawnSync } = require("child_process");

const ROOT_DIR = path.resolve(__dirname, "..");
const REACT_SCRIPTS_BUILD_PATH = path.join(
  ROOT_DIR,
  "node_modules",
  "react-scripts",
  "scripts",
  "build.js",
);

const result = spawnSync(process.execPath, [REACT_SCRIPTS_BUILD_PATH], {
  cwd: ROOT_DIR,
  stdio: "inherit",
  env: process.env,
});

if (result.error) {
  console.error(`[build:web] Failed to start react-scripts build: ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status || 0);
