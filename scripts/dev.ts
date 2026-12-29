import { spawn, type ChildProcess } from 'node:child_process'

const children: ChildProcess[] = [
  spawn(process.execPath, ['--watch', 'server/main.ts'], {
    stdio: 'inherit',
    env: { ...process.env, ADMIN_DEV: '1' },
  }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
]

let stopping = false
function stop(code: number): void {
  if (stopping) return
  stopping = true
  for (const c of children) c.kill()
  process.exitCode = code
}

for (const c of children) c.on('exit', (code) => stop(code ?? 0))
process.on('SIGINT', () => stop(0))
