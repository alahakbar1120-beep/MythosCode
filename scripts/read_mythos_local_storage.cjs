const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PROFILE_TAR_PATH = path.join(os.homedir(), 'AppData', 'Local', 'freebuff', 'profile.tar');

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function main() {
  if (!fs.existsSync(PROFILE_TAR_PATH)) {
    console.error('Freebuff profile tarballs not found at ' + PROFILE_TAR_PATH);
    console.log('Expected path: ' + PROFILE_TAR_PATH);
    console.log('Usage report needs localStorage data from the desktop app.');
    process.exit(1);
  }

  const stat = fs.statSync(PROFILE_TAR_PATH);
  console.log('Profile tarball: ' + PROFILE_TAR_PATH);
  console.log('Size: ' + stat.size + ' bytes');
  console.log('SHA-256: ' + sha256Hex(fs.readFileSync(PROFILE_TAR_PATH)));

  const names = fs.readdirSync(PROFILE_TAR_PATH).filter((name) => name.startsWith('profile-') && name.endsWith('.tar'));
  console.log('Profile files: ' + names.length);
  for (const name of names.slice(0, 5)) {
    const filePath = path.join(PROFILE_TAR_PATH, name);
    const fileStat = fs.statSync(filePath);
    console.log('  ' + name + ' - ' + fileStat.size + ' bytes');
  }

  console.log('To extract a profile file, use one of these commands:');
  console.log('  tar -xf "' + PROFILE_TAR_PATH + '/profile-<id>.tar" -C /tmp');
  console.log('  powershell -NoProfile -Command "Expand-Archive -Path \\"' + PROFILE_TAR_PATH + '/profile-<id>.tar\\" -DestinationPath C:\\temp"');
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exit(1);
}
