import {ReviewUploads,UploadError,UPLOAD_CHUNK,uploadGroups,uploadLimits} from './reviewUploads.js';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const base = '/api/travelgtc/v1/crm/content-review/pilot-20260922';
const files: Record<string, string> = {
  'need-a.png': 'image/png',
  'need-b.png': 'image/png',
  'need-c.png': 'image/png',
  'travelgtc-pilot-video.mp4': 'video/mp4',
  'travelgtc-pilot-voice.mp3': 'audio/mpeg',
  'travelgtc-pilot.srt': 'application/x-subrip',
  'travelgtc-pilot.vtt': 'text/vtt; charset=utf-8',
  'travelgtc-pilot-transcript.json': 'application/json; charset=utf-8',
  'PILOT-REPORT.md': 'text/plain; charset=utf-8',
  'calendar-14-days.md': 'text/plain; charset=utf-8',
};

const testTypes: Record<string, string> = {
  mp4: 'video/mp4', mp3: 'audio/mpeg', wav: 'audio/wav',
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp',
  srt: 'application/x-subrip', vtt: 'text/vtt; charset=utf-8',
  md: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8',
  json: 'application/json; charset=utf-8',
};
const testFilename = /^test-[a-z0-9-]{1,64}--[a-zA-Z0-9][a-zA-Z0-9_.-]{0,120}\.(mp4|mp3|wav|png|jpg|webp|srt|vtt|md|txt|json)$/;

async function readTestResults(directory: string): Promise<any[]> {
  let file;
  try { file = await open(join(directory, 'test-results.json'), constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 1048576) throw new Error('Invalid test catalog');
    const data = JSON.parse(await file.readFile('utf8'));
    if (data.schema_version !== 1 || !Array.isArray(data.tests)) throw new Error('Invalid test catalog');
    return data.tests;
  } finally { await file.close(); }
}

function byteRange(value: string, size: number): [number, number] | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || !size) return null;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ([first, last].some((v) => v !== null && !Number.isSafeInteger(v))) return null;
  if (first === null) return last && last > 0 ? [Math.max(0, size - last), size - 1] : null;
  if (first >= size || (last !== null && last < first)) return null;
  return [first, Math.min(last ?? size - 1, size - 1)];
}

export function registerContentReview(app: FastifyInstance, options: {
  directory: string;
  authorize: (request: FastifyRequest) => Promise<unknown>;
  onAuthError: (error: unknown, request: FastifyRequest, reply: FastifyReply) => unknown;
  allowedOrigins: string[];
}) {
  const uploads=new ReviewUploads(options.directory);
  async function protect(request: FastifyRequest, reply: FastifyReply) {
    reply.headers({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Vary': 'Origin, Cookie',
    });
    if ((request.headers.origin && !options.allowedOrigins.includes(request.headers.origin)) ||
        request.headers['sec-fetch-site'] === 'cross-site') {
      return reply.code(403).send({ ok: false, error: { code: 'review_origin_denied' } });
    }
    try { const session=await options.authorize(request); (request as any).reviewUser=(session as any)?.user?.userId; }
    catch (error) { return options.onAuthError(error, request, reply); }
  }

  // Encapsulated binary parser; auth and origin checks run before reading any upload body.
  app.register(async uploadApp=>{
    uploadApp.addContentTypeParser('application/octet-stream',{parseAs:'buffer',bodyLimit:UPLOAD_CHUNK},(_req,body,done)=>done(null,body));
    const auth=async(req:FastifyRequest,reply:FastifyReply)=>{await protect(req,reply);if(!reply.sent&&!(req as any).reviewUser)return reply.code(403).send({ok:false});};
    async function run(reply:FastifyReply,fn:()=>Promise<unknown>){try{return reply.send({ok:true,...(await fn() as object)});}catch(e){return reply.code(e instanceof UploadError?e.status:503).send({ok:false,error:{message:e instanceof UploadError?e.message:'Не удалось сохранить файл. Повторите загрузку.'}});}}
    uploadApp.post(base+'/uploads',{onRequest:auth,bodyLimit:4096},async(req,reply)=>run(reply,()=>uploads.start((req as any).reviewUser,(req.body as any)?.title,(req.body as any)?.size,(req.body as any)?.name,(req.body as any)?.group_id,(req.body as any)?.room,(req.body as any)?.comment)));
    uploadApp.put<{Params:{id:string};Querystring:{offset:string}}>(base+'/uploads/:id',{onRequest:auth,bodyLimit:UPLOAD_CHUNK},async(req,reply)=>run(reply,()=>uploads.chunk((req as any).reviewUser,req.params.id,req.query.offset,req.body as Buffer)));
    uploadApp.post<{Params:{id:string}}>(base+'/uploads/:id/complete',{onRequest:auth,bodyLimit:1024},async(req,reply)=>run(reply,async()=>({card:await uploads.finish((req as any).reviewUser,req.params.id)})));
    uploadApp.delete<{Params:{id:string}}>(base+'/uploads/:id',{onRequest:auth},async(req,reply)=>run(reply,async()=>{await uploads.cancel((req as any).reviewUser,req.params.id);return {}; }));
  });

  app.get(base, { preHandler: protect }, async (_request, reply) => {
    try {
      const file = await open(join(options.directory, 'review.json'), constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        if (!(await file.stat()).isFile()) throw new Error('Not a file');
        const review = JSON.parse(await file.readFile('utf8'));
        return reply.send({ ok: true, review: { ...review, upload_groups: uploadGroups, upload_limits: uploadLimits, test_results: [...await uploads.cards(),...await readTestResults(options.directory)] } });
      } finally { await file.close(); }
    } catch {
      return reply.code(503).send({ ok: false, error: { code: 'review_unavailable', message: 'Материалы временно недоступны.' } });
    }
  });

  app.get<{ Params: { filename: string } }>(`${base}/files/:filename`, { preHandler: protect }, async (request, reply) => {
    const name = request.params.filename;
    let uploaded:{path:string;mime:string}|null=null;
    if(name.startsWith('test-upload-')){try{uploaded=await uploads.path(name);}catch{return reply.code(404).send({ok:false});}}
    let contentType = uploaded?.mime || (Object.hasOwn(files, name) ? files[name] : undefined);
    if (!contentType && testFilename.test(name)) {
      try {
        const tests = await readTestResults(options.directory);
        const listed = tests.some((test) => test && Array.isArray(test.files) &&
          test.files.some((asset: { file?: string } | null) => asset?.file === name));
        if (listed) contentType = testTypes[name.split('.').pop()!];
      } catch { return reply.code(503).send({ ok: false }); }
    }
    if (!contentType) return reply.code(404).send({ ok: false });
    let file;
    try { file = await open(uploaded?.path||join(options.directory, name), constants.O_RDONLY | constants.O_NOFOLLOW); }
    catch { return reply.code(404).send({ ok: false }); }
    try {
      const stat = await file.stat();
      if (!stat.isFile()) { await file.close(); return reply.code(404).send({ ok: false }); }
      const range = request.headers.range && !request.headers['if-range']
        ? byteRange(request.headers.range, stat.size) : undefined;
      if (range === null) {
        await file.close();
        return reply.code(416).header('Content-Range', `bytes */${stat.size}`).send();
      }
      reply.type(contentType).header('Accept-Ranges', 'bytes').header('X-Content-Type-Options','nosniff');
      if (uploaded) reply.header('Content-Security-Policy',"default-src 'none'; sandbox");
      if ((request.query as any)?.download==='1' || /\.(md|txt|docx|xlsx|pptx|srt|json)$/.test(name)) {
        reply.header('Content-Disposition', `attachment; filename="${name}"`);
      }
      if (range) {
        reply.code(206).header('Content-Range', `bytes ${range[0]}-${range[1]}/${stat.size}`)
          .header('Content-Length', range[1] - range[0] + 1);
      } else reply.header('Content-Length', stat.size);
      return reply.send(file.createReadStream(range ? { start: range[0], end: range[1] } : {}));
    } catch {
      await file.close().catch(() => {});
      return reply.code(404).send({ ok: false });
    }
  });
}
