import { spawn } from 'node:child_process';
import process from 'node:process';

const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const worker = spawn(npmBin, ['run', 'dev:worker'], { stdio: 'inherit' });
const client = spawn(npmBin, ['run', 'dev:client'], { stdio: 'inherit' });

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  worker.kill('SIGTERM');
  client.kill('SIGTERM');
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
worker.on('exit', (code) => {
  if (!shuttingDown) shutdown(code ?? 1);
});
client.on('exit', (code) => {
  if (!shuttingDown) shutdown(code ?? 1);
});
