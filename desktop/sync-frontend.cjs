'use strict';
const fs = require('node:fs');
const path = require('node:path');
const bundled = path.resolve(__dirname, '..');
const { localFrontend } = require('../package.json');

// Only the explicitly configured test install in this checkout is linked.
// Distributed copies and npm start use their own files directly.
module.exports = function syncFrontend() {
  if (typeof localFrontend !== 'string' || !path.isAbsolute(localFrontend) ||
      path.join(localFrontend, 'dist', 'Eggist-Setup', 'resources', 'app') !== bundled ||
      !fs.existsSync(localFrontend)) return;

  // The existing service reads these files on every request. Publish the
  // HTML last so it cannot reference an incomplete script or stylesheet.
  const names = fs.readdirSync(bundled, {withFileTypes:true})
    .filter(entry => entry.isFile() && /\.(css|js)$/.test(entry.name))
    .map(entry => entry.name);
  names.push('index.html');
  const updates = [];
  for (const name of names) {
    const src = path.join(localFrontend,name), dest = path.join(bundled,name);
    if (!fs.lstatSync(src).isFile() || !fs.lstatSync(dest).isFile())
      throw Error('无法刷新界面文件 '+name);
    const content = fs.readFileSync(src);
    if (!content.length) throw Error('界面文件尚未写完，请稍后再试。');
    // A concurrent feature may refer to files outside the installed release.
    // Keep the last complete entry page until all of its assets are packaged.
    if (name === 'index.html') {
      const refs = content.toString('utf8').matchAll(/(?:src|href)=["']\.\/([^"'/?]+\.(?:js|css))(?=[?"'])/g);
      if ([...refs].some(([,file]) => !names.includes(file))) continue;
    }
    if (!content.equals(fs.readFileSync(dest))) updates.push({dest,content});
  }
  for (const {dest,content} of updates) {
    const temp = dest+'.'+process.pid+'.tmp';
    fs.writeFileSync(temp,content,{flag:'wx'});
    try { fs.renameSync(temp,dest); }
    finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
};
