import { mkdir, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const directory = path.join(root, '.business-preview.local')
const port = Number(process.env.PORT || 3232)
await mkdir(directory, { recursive: true })
await writeFile(path.join(directory, 'index.html'), '<!doctype html><html lang="uk"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Xelay для бізнесу</title></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>')
await writeFile(path.join(directory, 'main.tsx'), "import React from 'react'\nimport { createRoot } from 'react-dom/client'\nimport '../src/index.css'\nimport { LocalBusinessPreview } from '../src/components/business/LocalBusinessPreview'\ncreateRoot(document.getElementById('root')!).render(<React.StrictMode><LocalBusinessPreview /></React.StrictMode>)\n")
const child = spawn(process.execPath, [path.join(root, 'scripts/serve-app.mjs'), '--fixture', path.join(directory, 'index.html'), '--port', String(port)], { cwd: root, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: 'http://127.0.0.1:9', VITE_SUPABASE_ANON_KEY: 'local-preview-only' } })
console.log(`http://127.0.0.1:${port}/.business-preview.local/index.html`)
child.on('error', error => { console.error(error.message); process.exitCode = 1 })
child.on('exit', code => { process.exitCode = code ?? 0 })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
