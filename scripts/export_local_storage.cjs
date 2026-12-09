const fs = require('fs');
const path = require('path');

const SRC_DIR = path.join(__dirname, '..', 'src-tauri', 'src');
const DEST_DIR = path.join(__dirname, '..', 'node_modules', '.cache');
const DEST_PATH = path.join(DEST_DIR, 'local-storage.json');

function findLocalStorageFile() {
  const candidates = [
    path.join(SRC_DIR, 'local-storage.json'),
    path.join(SRC_DIR, '..', 'local-storage.json'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function main() {
  const srcPath = findLocalStorageFile();
  if (!srcPath) {
    console.error('Local storage export file not found. Place a localStorage export at src-tauri/src/local-storage.json or project root.');
    process.exit(1);
  }

  fs.mkdirSync(DEST_DIR, { recursive: true });
  const raw = fs.readFileSync(srcPath, 'utf8');
  const data = JSON.parse(raw);

  fs.writeFileSync(DEST_PATH, JSON.stringify(data, null, 2));
  console.log('Exported localStorage to ' + DEST_PATH);
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exit(1);
}
