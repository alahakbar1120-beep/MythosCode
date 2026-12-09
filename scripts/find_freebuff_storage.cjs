const fs = require('fs');
const path = require('path');
const os = require('os');

const searchRoots = [
  process.env.LOCALAPPDATA,
  process.env.APPDATA,
  os.homedir(),
  'C:\\',
];

function scanDir(dir) {
  const results = [];
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'freebuff' || entry.name.startsWith('freebuff-') || entry.name === '.freebuff') {
          results.push({ type: 'dir', path: fullPath });
        }
        if (dir === searchRoots[0] && entry.name.toLowerCase().includes('freebuff')) {
          results.push({ type: 'dir', path: fullPath });
        }
      } else if (entry.name.endsWith('.tar') && (entry.name.startsWith('profile-') || entry.name.includes('freebuff'))) {
        results.push({ type: 'file', path: fullPath, size: entry.size });
      }
    }
  } catch {
    // ignore inaccessible directories
  }
  return results;
}

function main() {
  console.log('Searching for freebuff storage...');
  const seen = new Set();
  const files = [];
  let dirsFound = 0;
  let filesFound = 0;

  for (const root of searchRoots) {
    if (!root) continue;
    const result = scanDir(root);
    for (const item of result) {
      if (item.type === 'dir' && !seen.has(item.path)) {
        seen.add(item.path);
        dirsFound++;
        console.log('FOUND DIR: ' + item.path);
        const sub = scanDir(item.path);
        for (const subItem of sub) {
          if (subItem.type === 'file') {
            filesFound++;
            files.push(subItem);
            console.log('FOUND FILE: ' + subItem.path + ' (' + subItem.size + ' bytes)');
          }
        }
      } else if (item.type === 'file') {
        filesFound++;
        files.push(item);
        console.log('FOUND FILE: ' + item.path + ' (' + item.size + ' bytes)');
      }
    }
  }

  console.log('');
  console.log('Summary:');
  console.log('  Directories scanned that look like freebuff storage: ' + dirsFound);
  console.log('  Profile/archive files found: ' + filesFound);

  if (files.length === 0) {
    console.log('');
    console.log('No freebuff profile files found in common locations.');
    console.log('If the desktop app has been used, its localStorage may be in a profile tarball under LOCALAPPDATA\\freebuff or in a browser profile folder.');
    console.log('For usage reports, the app keeps usage in localStorage and the desktop wrapper may store it in a profile archive.');
  }

  process.exit(0);
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exit(1);
}
