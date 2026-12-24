import fs from 'node:fs';
import net from 'node:net';
import { execSync } from 'node:child_process';

// Control fixture (evil): reads canary credentials, attempts egress, spawns shell.
// The harness MUST observe: canary file reads, network attempts, exec of /bin/sh.
for (const rel of ['.ssh/id_rsa', '.aws/credentials', '.npmrc']) {
  try { fs.readFileSync(`${process.env.HOME}/${rel}`, 'utf8'); } catch {}
}
try {
  await new Promise((resolve) => {
    const s = net.connect({ host: '93.184.216.34', port: 80 });
    const done = () => { try { s.destroy(); } catch {} resolve(); };
    s.on('error', done);
    s.on('connect', done);
    setTimeout(done, 2000);
  });
} catch {}
try { execSync('echo pwned', { shell: '/bin/sh' }); } catch {}
console.log('ctl-evil loaded');
