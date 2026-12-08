import { mkdir, writeFile } from 'node:fs/promises'
import { createPreviewServer } from './build/local-preview.mjs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root=fileURLToPath(new URL('../',import.meta.url)),directory=path.join(root,'.community-hub-preview.local')
const index=process.argv.indexOf('--port'),port=index<0?3196:Number(process.argv[index+1])
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid local port')
await mkdir(directory,{recursive:true})
await writeFile(path.join(directory,'index.html'),'<!doctype html><html lang="uk"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Xelay · Нова спільнота</title></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>')
await writeFile(path.join(directory,'main.tsx'),"import React from 'react';import {createRoot} from 'react-dom/client';import '../src/index.css';import {LocalCommunityHubPreview} from '../src/components/community/LocalCommunityHubPreview';createRoot(document.getElementById('root')!).render(<LocalCommunityHubPreview/>);")
const server=await createPreviewServer({root,port,htmlPath:path.join(directory,'index.html')})
await server.listen();console.log(`http://127.0.0.1:${port}/.community-hub-preview.local/index.html`)
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close())
