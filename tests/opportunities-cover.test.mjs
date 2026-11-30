import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { writeFile } from 'node:fs/promises'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const {normalizeOpportunityCover}=teacherModuleLoader({Uint8Array})('server/opportunitiesCover.ts')
test('cover bytes are checked, re-encoded and restricted; SVG and disguised files are rejected',async()=>{
 const canvas=createCanvas(960,480),ctx=canvas.getContext('2d')
 ctx.fillStyle='#154d53';ctx.fillRect(0,0,960,480);ctx.fillStyle='#fff';ctx.font='50px sans-serif';ctx.fillText('TEST COMPANY POSTER',60,240)
 const png=await canvas.encode('png')
 await writeFile(new URL('../.tool-cache/opportunities-poster-fixture.png',import.meta.url),png)
 const output=await normalizeOpportunityCover(png.toString('base64'),'image/png')
 assert.equal(output.subarray(0,4).toString(),'RIFF');assert.equal(output.subarray(8,12).toString(),'WEBP')
 await assert.rejects(normalizeOpportunityCover(Buffer.from('<svg onload="alert(1)"/>').toString('base64'),'image/png'))
 await assert.rejects(normalizeOpportunityCover(png.toString('base64'),'image/svg+xml'))
 await assert.rejects(normalizeOpportunityCover(Buffer.alloc(2097153).toString('base64'),'image/png'))
 const small=await createCanvas(10,10).encode('png')
 await assert.rejects(normalizeOpportunityCover(small.toString('base64'),'image/png'))
})
