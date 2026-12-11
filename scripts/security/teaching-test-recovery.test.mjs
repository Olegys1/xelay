import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { randomUUID } from 'node:crypto'
function load(path, globals) {
 const module={exports:{}}
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../../src/'+path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,...globals})
 return module.exports
}
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve()}
test('phones, tablets and touch laptops avoid keyboard-sensitive native fullscreen',()=>{
 const {teachingTestUsesNativeFullscreen: uses}=load('lib/teachingTestFullscreen.ts',{})
 assert.equal(uses({maxTouchPoints:5,coarsePointer:true}),false)
 assert.equal(uses({maxTouchPoints:5,coarsePointer:false}),false)
 assert.equal(uses({maxTouchPoints:0,coarsePointer:true}),false)
 assert.equal(uses({maxTouchPoints:0,coarsePointer:false}),true)
})
function fixture(initial='visible') {
 const effects=[], events=new Map(), timers=new Map(), reports=[], storage=Object.create({getItem(k){return this[k]??null},setItem(k,v){this[k]=v},removeItem(k){delete this[k]}})
 let tick=0,id=0, online=true
 const document={visibilityState:initial,addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k)}
 const window={addEventListener:document.addEventListener,removeEventListener:document.removeEventListener,setTimeout:(f,ms)=>{timers.set(++id,{f,at:tick+ms});return id},clearTimeout:i=>timers.delete(i),setInterval:()=>999,clearInterval:()=>{}}
 const api=load('components/teaching/useTeachingTestTabGuard.ts',{document,window,localStorage:storage,crypto:{randomUUID},require:()=>({useRef:v=>({current:v}),useState:v=>[v,()=>{}],useEffect:f=>effects.push(f)})})
 const hook=api.useTeachingTestTabGuard('owner:attempt',()=>online,async event=>{reports.push(event);return true})
 const cleanup=effects.map(f=>f())
 return {reports,storage,hook,setOnline:v=>{online=v},event:k=>events.get(k)?.(),hide(){document.visibilityState='hidden';events.get('visibilitychange')?.()},show(){document.visibilityState='visible';events.get('visibilitychange')?.()},async advance(ms){tick+=ms;for(const [k,t] of [...timers])if(t.at<=tick){timers.delete(k);t.f()}await flush()},cleanup(){cleanup.forEach(f=>f?.())}}
}
test('transient visibility loss does not submit; sustained departure submits once',async()=>{
 const h=fixture();h.hide();await h.advance(1000);h.show();await h.advance(1000);assert.equal(h.reports.length,0)
 h.hide();await h.advance(1500);assert.equal(h.reports.length,1);h.cleanup()
})
test('keyboard resize and focus events do not submit an answer or record an exit',async()=>{
 const h=fixture();h.event('blur');h.event('resize');h.event('focus');await h.advance(10000)
 assert.equal(h.reports.length,0);assert.equal(Object.keys(h.storage).length,0);h.cleanup()
})
test('reload lifecycle in either event order does not manufacture an exit',async()=>{
 for(const first of [true,false]){const h=fixture();if(first)h.hide();h.event('pagehide');if(!first)h.hide();await h.advance(2000);assert.equal(h.reports.length,0);h.show();h.event('pageshow');h.hide();await h.advance(1500);assert.equal(h.reports.length,1);h.cleanup()}
})
test('hidden initial mount and offline genuine departure are recorded and retried',async()=>{
 const h=fixture('hidden');h.setOnline(false);await h.advance(1500);assert.equal(h.reports.length,0);assert.equal(Object.keys(h.storage).length,1)
 h.setOnline(true);h.event('online');await flush();assert.equal(h.reports.length,1);assert.equal(Object.keys(h.storage).length,0);h.cleanup()
})
test('explicit confirmed exit stays immediate; unmount cancels pending visibility work',async()=>{
 const h=fixture();await h.hook.requestExit();assert.equal(h.reports.length,1);h.hide();h.cleanup();await h.advance(2000);assert.equal(h.reports.length,1)
})
test('hung request including ignored abort releases caller; late response cannot replace timeout',async()=>{
 const {teachingTestRequest}=load('lib/teachingTestRequest.ts',{AbortController,setTimeout,clearTimeout})
 let signal,resolve
 const task=teachingTestRequest(s=>{signal=s;return new Promise(r=>resolve=r)},10)
 await assert.rejects(task,/TEST_REQUEST_TIMEOUT/);assert.equal(signal.aborted,true);resolve('late');await flush()
 assert.equal(await teachingTestRequest(async()=>42,100),42)
 await assert.rejects(teachingTestRequest(async()=>{throw Error('network')},100),/network/)
})
