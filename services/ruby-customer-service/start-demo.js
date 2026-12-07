import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const directory = join(import.meta.dirname, 'demo-run');
mkdirSync(directory, { recursive: true, mode: 0o700 });
process.chdir(directory);
if (!existsSync('directory.json')) await import('./demo.js');

console.log('Demo account logins:', join(directory, 'logins.txt'));
const result = spawnSync(process.execPath, [join(import.meta.dirname, 'server.js')], {
  stdio: 'inherit',
  env: { ...process.env, RUBY_DIRECTORY: join(directory, 'directory.json'),
    RUBY_DB: join(directory, 'tickets.sqlite'), RUBY_NOTIFICATION_RELAY: '' }
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
