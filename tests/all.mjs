// Runs the browser test groups side by side, then the frame timing by itself so nothing else is using the GPU.
import { spawn } from 'node:child_process';
import path from 'node:path';
const e2e = path.resolve(import.meta.dirname, 'e2e.mjs');
const env = { ...process.env, FIXTURES: process.env.FIXTURES ?? path.resolve(import.meta.dirname, 'out/fixtures') };
const run = (g) => new Promise((ok) => {
  const p = spawn(process.execPath, [e2e, g], { env });
  let s = '';
  p.stdout.on('data', (d) => { s += d; }); p.stderr.on('data', (d) => { s += d; });
  p.on('close', (code) => { console.log(`--- ${g}${code ? ' FAILED' : ''}\n${s.trimEnd()}`); ok(code === 0); });
});
const good = await Promise.all(['rjukan', 'shadows', 'map', 'pins', 'files', 'pdf', 'video', 'context', 'link'].map(run));
good.push(await run('frame'));
process.exit(good.every(Boolean) ? 0 : 1);
