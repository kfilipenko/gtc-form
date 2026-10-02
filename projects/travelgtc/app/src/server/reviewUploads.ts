import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,readdir,stat,open,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
export const UPLOAD_CHUNK=512*1024, UPLOAD_MAX=200*1024*1024;
const QUOTA=2*1024*1024*1024, TTL=24*60*60*1000;
const validId=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export class UploadError extends Error {constructor(public status:number,message:string){super(message);}}
interface Entry {id:string;owner:string;title:string;size:number;created:string;ready:boolean;published?:string;sha256?:string;}
// Validate the MP4 box structure and video track, not creative quality or full decoding.
async function checkMp4(path:string,size:number){
 const file=await open(path,'r');let at=0,boxes=0,ftyp=false,mdat=false,video=false;
 function videoTrack(buf:Buffer,start=0,end=buf.length,depth=0):boolean{
  if(depth>4)return false;
  for(let pos=start;pos+8<=end;){const n=buf.readUInt32BE(pos),type=buf.toString('ascii',pos+4,pos+8);if(n<8||pos+n>end)return false;
   if(type==='hdlr'&&n>=24&&buf.toString('ascii',pos+16,pos+20)==='vide')return true;
   if(['trak','mdia'].includes(type)&&videoTrack(buf,pos+8,pos+n,depth+1))return true;pos+=n;
  }return false;
 }
 try{while(at<size){if(++boxes>10000)throw Error();const head=Buffer.alloc(16);const {bytesRead}=await file.read(head,0,16,at);if(bytesRead<8)throw Error();let n=head.readUInt32BE(0),header=8;const type=head.toString('ascii',4,8);
  if(n===1){if(bytesRead<16)throw Error();n=Number(head.readBigUInt64BE(8));header=16;}else if(n===0)n=size-at;
  if(!Number.isSafeInteger(n)||n<header||at+n>size)throw Error();
  if(at===0&&type!=='ftyp')throw Error();if(type==='ftyp'){if(n<16||n>4096)throw Error();ftyp=true;}
  if(type==='mdat'&&n>header)mdat=true;
  if(type==='moov'){if(n>16*1024*1024)throw Error();const b=Buffer.alloc(n-header);await file.read(b,0,b.length,at+header);video=videoTrack(b);}
  at+=n;
 }if(!ftyp||!mdat||!video)throw Error();}catch{throw new UploadError(422,'Файл не распознан как целое MP4-видео. Экспортируйте ролик в MP4 и повторите.');}finally{await file.close();}
}
export class ReviewUploads {
 readonly directory:string;private queue:Promise<unknown>=Promise.resolve();
 constructor(directory:string){this.directory=join(directory,'owner-uploads');}
 private lock<T>(fn:()=>Promise<T>):Promise<T>{const result=this.queue.then(fn);this.queue=result.catch(()=>{});return result;}
 private async entry(id:string){if(!validId.test(id))throw new UploadError(404,'Загрузка не найдена.');try{return JSON.parse(await readFile(join(this.directory,id+'.json'),'utf8')) as Entry;}catch{throw new UploadError(404,'Загрузка не найдена.');}}
 private async save(e:Entry){const p=join(this.directory,e.id+'.json');await writeFile(p+'.tmp',JSON.stringify(e),{mode:0o600});await rename(p+'.tmp',p);}
 async entries():Promise<Entry[]>{let names:string[];try{names=await readdir(this.directory);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e;}const out:Entry[]=[];for(const name of names)if(name.endsWith('.json')&&validId.test(name.slice(0,-5)))out.push(await this.entry(name.slice(0,-5)));return out;}
 start(owner:string,title:unknown,size:unknown){return this.lock(async()=>{
  if(typeof title!=='string'||!title.trim()||title.length>160||!Number.isSafeInteger(size)||Number(size)<32||Number(size)>UPLOAD_MAX)throw new UploadError(400,'Укажите название и MP4 размером до 200 МБ.');
  await mkdir(this.directory,{recursive:true,mode:0o700});const entries=await this.entries();let reserved=0,pending=0;
  for(const e of entries){if(!e.ready&&Date.now()-Date.parse(e.created)>TTL){await rm(join(this.directory,e.id+'.part'),{force:true});await rm(join(this.directory,e.id+'.mp4'),{force:true});await rm(join(this.directory,e.id+'.json'),{force:true});continue;}reserved+=e.size;if(!e.ready)pending++;}
  if(reserved+Number(size)>QUOTA||pending>=8||entries.length>=1000)throw new UploadError(409,'Хранилище загрузок заполнено. Сообщите администратору.');
  const e:Entry={id:randomUUID(),owner,title:title.trim(),size:Number(size),created:new Date().toISOString(),ready:false};
  await writeFile(join(this.directory,e.id+'.part'),Buffer.alloc(0),{flag:'wx',mode:0o600});await this.save(e);return {id:e.id,chunk_size:UPLOAD_CHUNK};
 });}
 chunk(owner:string,id:string,offset:unknown,body:Buffer){return this.lock(async()=>{
  const e=await this.entry(id);if(e.owner!==owner)throw new UploadError(403,'Эта загрузка принадлежит другому участнику команды.');
  if(e.ready||Date.now()-Date.parse(e.created)>TTL)throw new UploadError(409,'Загрузка уже завершена или истекла.');
  const file=await open(join(this.directory,id+'.part'),'r+');try{const current=(await file.stat()).size;
   if(!Number.isSafeInteger(Number(offset))||Number(offset)!==current)throw new UploadError(409,'Нарушена последовательность загрузки. Начните заново.');
   if(!Buffer.isBuffer(body)||body.length<1||body.length>UPLOAD_CHUNK||current+body.length>e.size)throw new UploadError(413,'Превышен размер файла или части.');
   let written=0;while(written<body.length){const r=await file.write(body,written,body.length-written,current+written);if(!r.bytesWritten)throw Error('Write failed');written+=r.bytesWritten;}
   return {received:current+body.length};
  }finally{await file.close();}
 });}
 finish(owner:string,id:string){return this.lock(async()=>{
  const e=await this.entry(id);if(e.owner!==owner)throw new UploadError(403,'Загрузка недоступна.');if(e.ready)return this.card(e);
  let part=join(this.directory,id+'.part');try{await stat(part);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;part=join(this.directory,id+'.mp4');}if((await stat(part)).size!==e.size)throw new UploadError(409,'Файл загружен не полностью.');
  await checkMp4(part,e.size);const hash=createHash('sha256');const file=await open(part,'r');for await(const chunk of file.createReadStream())hash.update(chunk);e.sha256=hash.digest('hex');
  if(part.endsWith('.part'))await rename(part,join(this.directory,id+'.mp4'));e.ready=true;e.published=new Date().toISOString();await this.save(e);return this.card(e);
 });}
 cancel(owner:string,id:string){return this.lock(async()=>{const e=await this.entry(id);if(e.owner!==owner)throw new UploadError(403,'Загрузка недоступна.');if(e.ready)throw new UploadError(409,'Готовый ролик не удалён.');await rm(join(this.directory,id+'.part'),{force:true});await rm(join(this.directory,id+'.mp4'),{force:true});await rm(join(this.directory,id+'.json'),{force:true});});}
 card(e:Entry){return {id:'upload-'+e.id,date:e.created.slice(0,10),published_at:e.published,title:e.title,status:'OWNER_REVIEW_PENDING',status_label:'Загружено · ожидает просмотра',summary:'Исходное видео сохранено без перекодирования. Публикация в соцсетях не выполнялась.',notes:['Проверена структура MP4. Содержание, звук и права использования требуют просмотра.'],cost_note:'Загрузка без генерации.',receipt_id:e.id,source_manifest_sha256:e.sha256,files:[{kind:'video',primary:true,label:'Открыть исходное видео',file:'test-upload-'+e.id+'--video.mp4'}]};}
 async cards(){return (await this.entries()).filter(e=>e.ready).sort((a,b)=>b.created.localeCompare(a.created)).map(e=>this.card(e));}
 async path(name:string){const m=/^test-upload-([a-f0-9-]+)--video\.mp4$/.exec(name);if(!m)return null;const e=await this.entry(m[1]);if(!e.ready)return null;return join(this.directory,e.id+'.mp4');}
}
