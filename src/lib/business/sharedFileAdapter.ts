import type {OpportunitiesRepository} from '../opportunities/types'
type Request=(path:string,body?:unknown)=>Promise<any>
export function sharedFileAdapter(request:Request):Pick<OpportunitiesRepository,'upload'|'uploadCover'|'coverUrl'|'fileUrl'>{
 async function encode(file:File){if(file.size>10485760)throw Error('Максимальний розмір файлу 10 МБ.');return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(Error('Не вдалося прочитати файл.'));reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.readAsDataURL(file)})}
 async function url(id:string){const value=await request('file-read',{id});const bytes=Uint8Array.from(atob(value.data),(x:string)=>x.charCodeAt(0));const result=URL.createObjectURL(new Blob([bytes],{type:value.mime}));setTimeout(()=>URL.revokeObjectURL(result),300000);return result}
 return {upload:async(file,kind)=>request('file-upload',{kind,name:file.name,mime:file.type||'application/pdf',data:await encode(file)}),
 uploadCover:async(file,companyId)=>request('file-upload',{kind:'cover',companyId,name:file.name,mime:file.type,data:await encode(file)}),
 coverUrl:cover=>url(cover.id),fileUrl:file=>url(file.id)}
}
