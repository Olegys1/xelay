import {readFile,writeFile} from 'node:fs/promises'
import {randomUUID,createHash} from 'node:crypto'
import path from 'node:path'
import {build} from 'esbuild'
import {pathToFileURL} from 'node:url'

// Test transport only. Authentication and authorization still run in the SQL roles.
export async function sharedServices({db,root,dir,rpc,persist}) {
 const output=path.join(dir,'upload-validator.mjs')
 await build({entryPoints:[path.join(root,'server/opportunitiesCover.ts')],bundle:true,platform:'node',format:'esm',packages:'external',outfile:output,logLevel:'silent'})
 const {normalizeOpportunityCover}=await import(pathToFileURL(output).href)
 const validator=path.join(dir,'document-validator.mjs')
 await build({entryPoints:[path.join(root,'server/uploadContentValidation.ts')],bundle:true,platform:'node',format:'esm',packages:'external',outfile:validator,logLevel:'silent'})
 const {validateUploadContent}=await import(pathToFileURL(validator).href)
 await db.exec(`alter table storage.objects add column if not exists created_at timestamptz default now();
 create table if not exists local_fixture.assets(id uuid primary key,path text unique,owner_id uuid,kind text,bytes bytea,mime text);
 create table if not exists local_fixture.checkouts(id uuid primary key,owner_id uuid,kind text,order_id uuid,amount_minor integer,status text default 'pending',expires_at timestamptz,request_id uuid,unique(owner_id,request_id));`)
 async function service(sql,args){await db.exec('begin');try{await db.exec("set local role service_role;select set_config('request.jwt.claim.role','service_role',true)");const r=await db.query(sql,args);await db.exec('commit');return r.rows[0]?.data}catch(e){await db.exec('rollback');throw e}}
 async function settle(a,body){
  const o=(await db.query('select * from local_fixture.checkouts where id=$1 and owner_id=$2',[body.id,a.id])).rows[0]
  if(!o)throw Error('PAYMENT_NOT_FOUND')
  if((await db.query('select 1 from local_fixture.wfp_orders where kind=$1 and order_id=$2',[o.kind,o.order_id])).rows.length)throw Error('PAYMENT_REQUIRES_WAYFORPAY')
  if(o.status==='paid')return o
  if(o.status!=='pending'||new Date(o.expires_at)<=new Date())throw Error('PAYMENT_EXPIRED')
  if(!['approved','declined','cancelled'].includes(body.result))throw Error('PAYMENT_INVALID_RESULT')
  const payload={id:o.id,orderId:o.order_id,kind:o.kind,amount:o.amount_minor,currency:'UAH',mode:'test',result:body.result}
  // Explicit local simulation. It does not validate a payment provider or its signature.
  // Production settlement must only follow an independently verified provider callback.
  if(payload.result==='approved'){
   if(o.kind==='plan')await service("select business_private.settle_plan($1,$2,$3,$4,'UAH','approved','test') data",[o.order_id,'local-event-'+o.id,'local-payment-'+o.id,o.amount_minor])
   else if(o.kind==='promotion')await service("select public.xelay_business_promotion_payment($1,$2,$3,'test') data",[o.order_id,'local-payment-'+o.id,o.amount_minor])
   else await service('select public.xelay_business_confirm_payment($1,$2,$3) data',[o.order_id,'local-payment-'+o.id,o.amount_minor])
  }
  await db.query('update local_fixture.checkouts set status=$2 where id=$1',[o.id,payload.result==='approved'?'paid':payload.result]);await persist()
  return {...o,status:payload.result==='approved'?'paid':payload.result}
 }
 return async function handle(route,a,body){
  if(route==='normalize-poster'){
   const match=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.cover||''))
   if(!match)throw Error('FILE_INVALID')
   return 'data:image/webp;base64,'+(await normalizeOpportunityCover(match[2],match[1])).toString('base64')
  }
  if(route==='checkout'){
   if((await db.query('select 1 from local_fixture.wfp_orders where kind=$1 and order_id=$2',[body.kind,body.id])).rows.length)throw Error('PAYMENT_REQUIRES_WAYFORPAY')
   if(!['plan','promotion','booking'].includes(body.kind))throw Error('PAYMENT_INVALID_KIND')
   const duplicate=(await db.query('select * from local_fixture.checkouts where owner_id=$1 and request_id=$2',[a.id,body.requestId])).rows[0]
   if(duplicate){if(duplicate.order_id!==body.id||duplicate.kind!==body.kind)throw Error('PAYMENT_REQUEST_CONFLICT');return duplicate}
   let row
   if(body.kind==='plan'){
    row=(await db.query("select amount_minor from business_private.plan_orders where id=$1 and owner_id=$2 and status='pending'",[body.id,a.id])).rows[0]
    if(row)await db.query("update business_private.plan_orders set mode='test' where id=$1",[body.id])
   }else if(body.kind==='promotion'){
    row=(await db.query("select amount_minor from business_private.promotions where id=$1 and owner_id=$2 and status='awaiting_payment' and mode='test'",[body.id,a.id])).rows[0]
   }else row=(await db.query("select price_minor amount_minor from business_private.bookings where id=$1 and student_id=$2 and status='awaiting_payment' and hold_until>now()",[body.id,a.id])).rows[0]
   if(!row)throw Error('PAYMENT_NOT_PENDING')
   const order=(await db.query("insert into local_fixture.checkouts(id,owner_id,kind,order_id,amount_minor,expires_at,request_id) values($1,$2,$3,$4,$5,now()+interval '15 minutes',$6) returning *",[randomUUID(),a.id,body.kind,body.id,row.amount_minor,body.requestId])).rows[0]
   await persist();return order
  }
  if(route==='checkout-result')return settle(a,body)
  if(route==='file-upload'){
   const kind=body.kind,name=String(body.name||'').slice(0,160)
   if(!['resume','company','opportunity','cover'].includes(kind)||!name||typeof body.data!=='string'||body.data.length>13981016)throw Error('FILE_INVALID')
   let bytes=Buffer.from(body.data,'base64'),mime='application/pdf',id=randomUUID(),filePath=a.id+'/'+kind+'/'+id+'.pdf',result
   if(bytes.toString('base64')!==body.data)throw Error('FILE_INVALID')
   if(kind==='cover'){
    await rpc(a,'xelay_opportunities_cover_access',{p_company:body.companyId,p_id:null})
    bytes=await normalizeOpportunityCover(body.data,body.mime);mime='image/webp';filePath=body.companyId+'/'+id+'.webp'
    result=await service('select public.xelay_opportunities_cover_register($1,$2,$3,$4) data',[id,a.id,body.companyId,name])
   }else{
    if(bytes.length>10485760||!name.toLowerCase().endsWith('.pdf')||body.mime!=='application/pdf')throw Error('FILE_INVALID')
    await validateUploadContent(bytes,'pdf','application/pdf')
    if(!await rpc(a,'xelay_opportunities_can_upload',{p_path:filePath}))throw Error('FILE_FORBIDDEN')
    const objectId=randomUUID(),date=new Date().toISOString()
    await db.query("insert into storage.objects(id,bucket_id,name,owner,metadata,updated_at) values($1,'opportunities-private',$2,$3,$4,$5)",[objectId,filePath,a.id,JSON.stringify({size:bytes.length,mimetype:mime}),date])
    try{
     await service('select public.xelay_opportunities_verify_file($1,$2,$3,$4,$5) data',[filePath,bytes.length,createHash('sha256').update(bytes).digest('hex'),objectId,date])
     result=await rpc(a,'xelay_opportunities_register_file',{p_file:{id,path:filePath,name,size:bytes.length,mime,kind,ownerId:a.id}})
    }catch(e){await db.query('delete from storage.objects where id=$1',[objectId]);throw e}
   }
   await db.query('insert into local_fixture.assets values($1,$2,$3,$4,$5,$6)',[id,filePath,a.id,kind,bytes,mime]);await persist();return result
  }
  if(route==='file-read'){
   const asset=(await db.query('select * from local_fixture.assets where id=$1',[body.id])).rows[0]
   if(!asset)throw Error('FILE_NOT_FOUND')
   if(asset.kind==='cover')await rpc(a,'xelay_opportunities_cover_access',{p_company:null,p_id:body.id})
   else if(!await rpc(a,'xelay_opportunities_can_read_file',{p_path:asset.path}))throw Error('FILE_FORBIDDEN')
   return {data:Buffer.from(asset.bytes).toString('base64'),mime:asset.mime}
  }
  throw Error('NOT_FOUND')
 }
}

export async function syncAcademicCatalog(db,dir,{remote=false}={}){
 let catalog=JSON.parse(await readFile(path.join(dir,'academic-catalog.json'),'utf8')),online=false
 if(remote){
  try{
   const source=JSON.parse(await readFile(path.join(dir,'catalog-source.json'),'utf8'))
   const tables=[['universities','universities','id,name,is_active'],['faculties','academic_units','id,name,university_id,is_active'],['programmes','academic_specialties','id,name,university_id,academic_unit_id,is_active']]
   const results=await Promise.all(tables.map(async([name,table,select])=>{const r=await fetch(source.url+'/rest/v1/'+table+'?select='+select+'&limit=10000',{headers:{apikey:source.key,Authorization:'Bearer '+source.key},signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('CATALOG_HTTP_'+r.status);const rows=await r.json();if(!Array.isArray(rows)||!rows.length)throw Error('CATALOG_EMPTY');return[name,rows]}))
   catalog=Object.fromEntries(results);online=true;await writeFile(path.join(dir,'academic-catalog.json'),JSON.stringify(catalog))
  }catch(e){console.warn('Reference catalogue: cached database snapshot ('+e.message+')')}
 }
 await db.exec('alter table universities add column if not exists is_active boolean default true;begin')
 try{
  for(const [key,table,columns] of [['universities','universities',['id','name','is_active']],['faculties','academic_units',['id','name','university_id','is_active']],['programmes','academic_specialties',['id','name','university_id','academic_unit_id','is_active']]]){
   await db.exec('update '+table+' set is_active=false')
   for(const row of catalog[key])await db.query('insert into '+table+'('+columns.join(',')+') values('+columns.map((_,i)=>'$'+(i+1)).join(',')+') on conflict(id) do update set '+columns.slice(1).map(c=>c+'=excluded.'+c).join(','),columns.map(c=>row[c]))
  }
  await db.exec('commit')
 }catch(e){await db.exec('rollback');throw e}
 return {online,universities:catalog.universities.length,faculties:catalog.faculties.length,programmes:catalog.programmes.length}
}
