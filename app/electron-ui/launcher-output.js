const fs = require('fs');
const path = require('path');

function generatedProfileFromLauncherOutput(output, generatedRoot, exists = fs.existsSync) {
  const matches = [...String(output || '').matchAll(/^__ENVORA_CONFIG__=(.+)$/gm)];
  if (matches.length !== 1) return null;
  const configPath = path.resolve(matches[0][1].trim());
  const profilePath = path.dirname(configPath);
  const relative = path.relative(path.resolve(generatedRoot), profilePath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || relative.includes(path.sep)) {
    return null;
  }
  if (path.basename(configPath).toLowerCase() !== 'config.json' || !exists(configPath)) {
    return null;
  }
  return { path: profilePath, name: path.basename(profilePath) };
}

async function createLauncherProfile(generatedRoot, launch) {
  fs.mkdirSync(generatedRoot, { recursive: true });
  const requestRoot = fs.mkdtempSync(path.join(generatedRoot, '.create-'));
  try {
    const output = await launch(requestRoot);
    let profile = generatedProfileFromLauncherOutput(output, requestRoot);
    if (!profile && !/^__ENVORA_CONFIG__=/m.test(output)) {
      // Older launchers omit the marker. Only this request writes into requestRoot.
      const candidates = fs.readdirSync(requestRoot, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && fs.existsSync(path.join(requestRoot, entry.name, 'config.json')));
      if (candidates.length === 1) {
        const name = candidates[0].name;
        profile = { path: path.join(requestRoot, name), name };
      }
    }
    if (!profile || !fs.lstatSync(profile.path).isDirectory()
        || !fs.lstatSync(path.join(profile.path, 'config.json')).isFile()) {
      throw new Error('启动器未返回本次创建的唯一配置目录。');
    }
    let name = profile.name;
    for (let suffix = 2; fs.existsSync(path.join(generatedRoot, name)); suffix++) {
      name = `${profile.name}-${suffix}`;
    }
    const destination = path.join(generatedRoot, name);
    fs.renameSync(profile.path, destination);
    return { path: destination, output: output.replaceAll(profile.path, () => destination) };
  } finally {
    fs.rmSync(requestRoot, { recursive: true, force: true });
  }
}

module.exports = { generatedProfileFromLauncherOutput, createLauncherProfile };
