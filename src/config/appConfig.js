const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'config.json');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const APPS_SCRIPT_PATH = path.join(ROOT_DIR, 'google-apps-script', 'SetupFormsAndSync.gs');

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

function saveConfig(next) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

module.exports = {
  ROOT_DIR,
  CONFIG_PATH,
  PUBLIC_DIR,
  APPS_SCRIPT_PATH,
  loadConfig,
  saveConfig,
};
