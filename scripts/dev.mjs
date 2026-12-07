import { spawn } from 'node:child_process';

const node = process.execPath;
const run = (binary, ...args) => spawn(node, [binary, ...args], { stdio: 'inherit' });
const server = run('node_modules/typescript/bin/tsc', '-p', 'tsconfig.server.json', '--watch', '--preserveWatchOutput');
const api = run('--watch', 'dist/server/src/index.js');
const web = run('node_modules/vite/bin/vite.js');
const children = [server, api, web];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill();
}
for (const child of children) child.on('exit', code => stop(code ?? 0));
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
