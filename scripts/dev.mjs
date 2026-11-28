import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const build = spawn('dotnet', ['build', join(root, 'server/NexusOms.Api.csproj'), '--nologo'], { cwd: root, stdio: 'inherit', windowsHide: true });
build.on('error', e => { console.error(e.message); process.exit(1); });
const [code] = await once(build, 'exit');
if (code !== 0) process.exit(code || 1);
const children = [
  spawn('dotnet', [join(root, 'server/bin/Debug/net10.0/NexusOms.Api.dll')], { cwd: join(root, 'server'), stdio: 'inherit', windowsHide: true }),
  spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js')], { cwd: root, stdio: 'inherit', windowsHide: true }),
];
let closing = false;
function close(exitCode = 0) { if (closing) return; closing = true; for (const child of children) child.kill(); process.exitCode = exitCode; }
for (const child of children) {
  child.on('error', e => { console.error(e.message); close(1); });
  child.on('exit', code => close(code || 0));
}
process.on('SIGINT', () => close()); process.on('SIGTERM', () => close());
console.log('\nNexusOMS Local: http://127.0.0.1:5173 | API: http://127.0.0.1:5080\nCtrl+C để dừng cả hai tiến trình.\n');
