import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,readdir,stat,open,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
export const UPLOAD_CHUNK=512*1024;
const QUOTA=2*1024*1024*1024, TTL=24*60*60*1000;
const validId=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const formats={
 mp4:{kind:'video',mime:'video/mp4',max:200*1024*1024},
 jpg:{kind:'image',mime:'image/jpeg',max:25*1024*1024},
 jpeg:{kind:'image',mime:'image/jpeg',max:25*1024*1024},
 png:{kind:'image',mime:'image/png',max:25*1024*1024},
 webp:{kind:'image',mime:'image/webp',max:25*1024*1024},
 pdf:{kind:'pdf',mime:'application/pdf',max:50*1024*1024},
 mp3:{kind:'audio',mime:'audio/mpeg',max:100*1024*1024},
 wav:{kind:'audio',mime:'audio/wav',max:100*1024*1024},
 m4a:{kind:'audio',mime:'audio/mp4',max:100*1024*1024},
 txt:{kind:'document',mime:'text/plain; charset=utf-8',max:5*1024*1024},
 md:{kind:'document',mime:'text/markdown; charset=utf-8',max:5*1024*1024},
 docx:{kind:'document',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',max:50*1024*1024},
 xlsx:{kind:'document',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',max:50*1024*1024},
 pptx:{kind:'document',mime:'application/vnd.openxmlformats-officedocument.presentationml.presentation',max:50*1024*1024},
} as const;
type Extension=keyof typeof formats;
const groups={general:{project_id:'0040',episode_id:'general',title:'Общие материалы'},'office-krasnodar-256':{project_id:'0040',episode_id:'office-krasnodar-256',title:'Офис Краснодар — 256 м²'}} as const;
type GroupId=keyof typeof groups;
export const uploadGroups=Object.entries(groups).map(([id,value])=>({id,...value}));
export const uploadLimits=Object.entries(formats).map(([extension,value])=>({extension,max_size:value.max}));
export class UploadError extends Error {constructor(public status:number,message:string){super(message);}}
interface Entry {id:string;owner:string;title:string;size:number;created:string;ready:boolean;published?:string;sha256?:string;extension?:Extension;originalName?:string;groupId?:GroupId;room?:string;comment?:string;}
function mediaTrack(buf:Buffer,want:'vide'|'soun',start=0,end=buf.length,depth=0):boolean{
 if(depth>4)return false;
 for(let pos=start;pos+8<=end;){const n=buf.readUInt32BE(pos),type=buf.toString('ascii',pos+4,pos+8);if(n<8||pos+n>end)return false;
  if(type==='hdlr'&&n>=24&&buf.toString('ascii',pos+16,pos+20)===want)return true;
  if(['trak','mdia'].includes(type)&&mediaTrack(buf,want,pos+8,pos+n,depth+1))return true;pos+=n;
 }return false;
}
async function checkIsoMedia(path:string,size:number,want:'vide'|'soun'){
 const file=await open(path,'r');let at=0,boxes=0,ftyp=false,mdat=false,track=false;
 try{while(at<size){if(++boxes>10000)throw Error();const head=Buffer.alloc(16);const {bytesRead}=await file.read(head,0,16,at);if(bytesRead<8)throw Error();let n=head.readUInt32BE(0),header=8;const type=head.toString('ascii',4,8);
  if(n===1){if(bytesRead<16)throw Error();n=Number(head.readBigUInt64BE(8));header=16;}else if(n===0)n=size-at;
  if(!Number.isSafeInteger(n)||n<header||at+n>size)throw Error();
  if(at===0&&type!=='ftyp')throw Error();if(type==='ftyp'){if(n<16||n>4096)throw Error();ftyp=true;}
  if(type==='mdat'&&n>header)mdat=true;
  if(type==='moov'){if(n>16*1024*1024)throw Error();const b=Buffer.alloc(n-header);await file.read(b,0,b.length,at+header);track=mediaTrack(b,want);}
  at+=n;
 }if(!ftyp||!mdat||!track)throw Error();}catch{throw new UploadError(422,'Файл не распознан как целое MP4/M4A с нужной дорожкой.');}finally{await file.close();}
}
async function checkOfficeZip(path:string,size:number,extension:Extension){
 const file=await open(path,'r');
 try{
  const head=Buffer.alloc(4);await file.read(head,0,4,0);if(head.readUInt32LE(0)!==0x04034b50)throw Error();
  const tail=Buffer.alloc(Math.min(size,65557));await file.read(tail,0,tail.length,size-tail.length);
  let end=-1;for(let i=tail.length-22;i>=0;i--)if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){end=i;break;}
  if(end<0)throw Error();const count=tail.readUInt16LE(end+10),length=tail.readUInt32LE(end+12),offset=tail.readUInt32LE(end+16);
  if(!count||count>10000||length>4*1024*1024||offset+length>size)throw Error();
  const central=Buffer.alloc(length);await file.read(central,0,length,offset);const names=new Set<string>();let pos=0;
  for(let i=0;i<count;i++){
   if(pos+46>central.length||central.readUInt32LE(pos)!==0x02014b50||central.readUInt16LE(pos+8)&1)throw Error();
   const n=central.readUInt16LE(pos+28),extra=central.readUInt16LE(pos+30),comment=central.readUInt16LE(pos+32);
   if(pos+46+n+extra+comment>central.length)throw Error();names.add(central.toString('utf8',pos+46,pos+46+n));pos+=46+n+extra+comment;
  }
  if(pos!==central.length||!names.has('[Content_Types].xml')||!names.has(({docx:'word/document.xml',xlsx:'xl/workbook.xml',pptx:'ppt/presentation.xml'} as Record<string,string>)[extension]))throw Error();
 }catch{throw new UploadError(422,'Документ не распознан как целый файл DOCX/XLSX/PPTX нужного типа.');}finally{await file.close();}
}
async function checkFile(path:string,size:number,extension:Extension){
 if(extension==='mp4'||extension==='m4a')return checkIsoMedia(path,size,extension==='mp4'?'vide':'soun');
 if(['docx','xlsx','pptx'].includes(extension))return checkOfficeZip(path,size,extension);
 if(extension==='txt'||extension==='md'){
  try{const b=await readFile(path);if(b.includes(0))throw Error();new TextDecoder('utf-8',{fatal:true}).decode(b);return;}catch{throw new UploadError(422,'Текстовый файл должен содержать корректный UTF-8 без двоичных данных.');}
 }
 const file=await open(path,'r');
 try{const first=Buffer.alloc(Math.min(64,size)),last=Buffer.alloc(Math.min(1024,size));await file.read(first,0,first.length,0);await file.read(last,0,last.length,size-last.length);
  let valid=false;
  if(extension==='jpg'||extension==='jpeg')valid=first.length>=4&&first[0]===0xff&&first[1]===0xd8&&last.at(-2)===0xff&&last.at(-1)===0xd9;
  if(extension==='png')valid=first.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&last.subarray(-8,-4).toString('ascii')==='IEND';
  if(extension==='webp')valid=first.toString('ascii',0,4)==='RIFF'&&first.toString('ascii',8,12)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(first.toString('ascii',12,16));
  if(extension==='pdf')valid=first.toString('ascii',0,5)==='%PDF-'&&last.toString('latin1').includes('%%EOF');
  if(extension==='mp3')valid=first.toString('ascii',0,3)==='ID3'||first.length>=2&&first[0]===0xff&&(first[1]&0xe0)===0xe0;
  if(extension==='wav')valid=first.toString('ascii',0,4)==='RIFF'&&first.toString('ascii',8,12)==='WAVE'&&first.includes(Buffer.from('fmt '));
  if(!valid)throw Error();
 }catch{throw new UploadError(422,'Содержимое файла не соответствует выбранному формату.');}finally{await file.close();}
}
function cleanText(value:unknown,max:number,label:string){if(typeof value!=='string')throw new UploadError(400,`Укажите ${label}.`);const out=value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\\/]/g,'').trim();if(!out||out.length>max)throw new UploadError(400,`Некорректное поле: ${label}.`);return out;}
export class ReviewUploads {
 readonly directory:string;private queue:Promise<unknown>=Promise.resolve();
 constructor(directory:string){this.directory=join(directory,'owner-uploads');}
 private lock<T>(fn:()=>Promise<T>):Promise<T>{const result=this.queue.then(fn);this.queue=result.catch(()=>{});return result;}
 private async entry(id:string){if(!validId.test(id))throw new UploadError(404,'Загрузка не найдена.');try{return JSON.parse(await readFile(join(this.directory,id+'.json'),'utf8')) as Entry;}catch{throw new UploadError(404,'Загрузка не найдена.');}}
 private async save(e:Entry){const p=join(this.directory,e.id+'.json');await writeFile(p+'.tmp',JSON.stringify(e),{mode:0o600});await rename(p+'.tmp',p);}
 async entries():Promise<Entry[]>{let names:string[];try{names=await readdir(this.directory);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e;}const out:Entry[]=[];for(const name of names)if(name.endsWith('.json')&&validId.test(name.slice(0,-5)))out.push(await this.entry(name.slice(0,-5)));return out;}
 start(owner:string,title:unknown,size:unknown,name?:unknown,groupId?:unknown,room?:unknown,comment?:unknown){return this.lock(async()=>{
  const originalName=name===undefined?'video.mp4':cleanText(name,180,'имя файла');
  const ext=originalName.split('.').at(-1)?.toLowerCase() as Extension;
  if(!Object.hasOwn(formats,ext))throw new UploadError(400,'Недопустимый формат файла.');
  const format=formats[ext],label=cleanText(title,160,'название');
  if(!Number.isSafeInteger(size)||Number(size)<1||Number(size)>format.max)throw new UploadError(400,`Файл .${ext} превышает допустимый размер.`);
  const group=(groupId??'general') as GroupId;if(!Object.hasOwn(groups,group))throw new UploadError(400,'Неизвестная группа материалов.');
  const roomText=room?cleanText(room,80,'помещение'):'';const commentText=comment?cleanText(comment,500,'комментарий'):'';
  await mkdir(this.directory,{recursive:true,mode:0o700});const entries=await this.entries();let reserved=0,pending=0;
  for(const e of entries){if(!e.ready&&Date.now()-Date.parse(e.created)>TTL){await rm(join(this.directory,e.id+'.part'),{force:true});await rm(join(this.directory,e.id+'.mp4'),{force:true});await rm(join(this.directory,e.id+'.json'),{force:true});continue;}reserved+=e.size;if(!e.ready)pending++;}
  if(reserved+Number(size)>QUOTA||pending>=8||entries.length>=1000)throw new UploadError(409,'Хранилище загрузок заполнено. Сообщите администратору.');
  const e:Entry={id:randomUUID(),owner,title:label,size:Number(size),created:new Date().toISOString(),ready:false,extension:ext,originalName,groupId:group,room:roomText,comment:commentText};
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
  await checkFile(part,e.size,e.extension||'mp4');const hash=createHash('sha256');const file=await open(part,'r');for await(const chunk of file.createReadStream())hash.update(chunk);e.sha256=hash.digest('hex');
  if(part.endsWith('.part'))await rename(part,join(this.directory,id+'.mp4'));e.ready=true;e.published=new Date().toISOString();await this.save(e);return this.card(e);
 });}
 cancel(owner:string,id:string){return this.lock(async()=>{const e=await this.entry(id);if(e.owner!==owner)throw new UploadError(403,'Загрузка недоступна.');if(e.ready)throw new UploadError(409,'Готовый файл не удалён.');await rm(join(this.directory,id+'.part'),{force:true});await rm(join(this.directory,id+'.mp4'),{force:true});await rm(join(this.directory,id+'.json'),{force:true});});}
 card(e:Entry){const ext=e.extension||'mp4',format=formats[ext],group=groups[e.groupId||'general'];return {id:'upload-'+e.id,date:e.created.slice(0,10),published_at:e.published,title:e.title,status:'OWNER_REVIEW_PENDING',status_label:'Загружено · ожидает просмотра',summary:'Исходный файл сохранён без преобразования. Публикация не выполнялась.',notes:[e.room?`Помещение: ${e.room}`:'',e.comment?`Комментарий: ${e.comment}`:''].filter(Boolean),cost_note:'Загрузка без генерации.',receipt_id:e.id,source_manifest_sha256:e.sha256,group_id:e.groupId||'general',project_id:group.project_id,episode_id:group.episode_id,room:e.room||'',comment:e.comment||'',original_name:e.originalName||'video.mp4',files:[{kind:format.kind,primary:true,label:'Открыть исходный файл',file:e.extension?`test-upload-${e.id}--file.${ext}`:`test-upload-${e.id}--video.mp4`}]};}
 async cards(){return (await this.entries()).filter(e=>e.ready).sort((a,b)=>b.created.localeCompare(a.created)).map(e=>this.card(e));}
 async path(name:string){const m=/^test-upload-([a-f0-9-]+)--(?:file\.([a-z0-9]+)|video\.mp4)$/.exec(name);if(!m)return null;const e=await this.entry(m[1]);if(!e.ready)return null;const ext=e.extension||'mp4';if(m[2]&&m[2]!==ext)return null;if(!m[2]&&e.extension)return null;return {path:join(this.directory,e.id+'.mp4'),mime:formats[ext].mime};}
}
