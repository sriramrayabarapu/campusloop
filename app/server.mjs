import {createServer} from 'node:http';
import {mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gemini} from './agents/gemini.mjs';
import {logNotifier,sendGridNotifier} from './agents/notification.mjs';
import {FirestoreRepository,SqliteRepository} from './repositories/records.mjs';
import {CloudPhotos,LocalPhotos} from './repositories/photos.mjs';
import {orchestrator} from './orchestrator.mjs';
import {sessions} from './api/sessions.mjs';
import {routes} from './api/routes.mjs';
import {InputError} from './models.mjs';

const staticFiles={
  '/':['static/index.html','text/html; charset=utf-8'],
  '/styles.css':['../dist/style.css','text/css; charset=utf-8'],
  '/detective.css':['static/detective.css','text/css; charset=utf-8'],
  '/detective.js':['static/detective.js','text/javascript; charset=utf-8']
};
const headers={
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':"default-src 'self'; script-src 'self' https://www.gstatic.com; style-src 'self'; img-src 'self' data: blob:; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com; frame-src https://*.firebaseapp.com; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'"
};
const send=(res,status,value)=>{
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
};

export async function makeServer(env=process.env,deps={}){
  const vercel=env.DEPLOY_TARGET==='vercel' || env.VERCEL==='1' || Boolean(env.VERCEL_URL);
  const hosted=vercel || Boolean(env.K_SERVICE);
  const folder=env.DATA_DIR || (hosted?'/tmp/campusloop':'.campusloop-data');
  await mkdir(folder,{recursive:true});
  const firebase=env.FIREBASE_WEB_CONFIG?JSON.parse(env.FIREBASE_WEB_CONFIG):null;
  const project=env.GOOGLE_CLOUD_PROJECT;
  let app, auth, emailFor;
  if(env.USE_FIRESTORE==='true' || env.GCS_BUCKET || firebase){
    if(!project)throw new Error('Set GOOGLE_CLOUD_PROJECT for enabled cloud services.');
    if(firebase && firebase.projectId!==project)throw new Error('Firebase and Cloud project must match.');
    const {initializeApp,applicationDefault,deleteApp}=await import('firebase-admin/app');
    const {randomUUID}=await import('node:crypto');
    const google=initializeApp({projectId:project,credential:applicationDefault()},'campusloop-'+randomUUID());
    app={close:()=>deleteApp(google)};
    if(env.USE_FIRESTORE==='true'){
      const {getFirestore}=await import('firebase-admin/firestore');
      app.repo=new FirestoreRepository(getFirestore(google));
    }
    if(env.GCS_BUCKET){
      const {getStorage}=await import('firebase-admin/storage');
      app.photos=new CloudPhotos(getStorage(google).bucket(env.GCS_BUCKET));
    }
    if(firebase){
      const {getAuth}=await import('firebase-admin/auth');
      const authClient=getAuth(google);
      auth=async token=>(await authClient.verifyIdToken(token,true)).uid;
      emailFor=async uid=>{
        const account=await authClient.getUser(uid);
        return account.emailVerified && !account.disabled?account.email:null;
      };
    }
  }
  if(firebase && (!app?.repo || !app?.photos))throw new Error('The signed-in shared board requires Firestore and Cloud Storage.');
  const repo=deps.repo || app?.repo || new SqliteRepository(join(folder,'reports.sqlite'));
  const photos=deps.photos || app?.photos || new LocalPhotos(join(folder,'photos'));
  const ai=deps.ai || gemini(env);
  const email=env.SENDGRID_API_KEY && env.NOTIFICATION_FROM && env.PUBLIC_ORIGIN && emailFor;
  const notifier=deps.notifier || (email?sendGridNotifier({
    key:env.SENDGRID_API_KEY,from:env.NOTIFICATION_FROM,origin:env.PUBLIC_ORIGIN,emailFor
  }):logNotifier);
  const logic=orchestrator({repo,photos,ai,notifier});
  const api=routes({repo,photos,logic,sessions:sessions({
    secret:env.SESSION_SECRET || undefined,cloud:hosted,authenticate:deps.authenticate || auth,staffToken:env.STAFF_TOKEN
  }),config:{firebase,ai:ai.enabled,vercel}});
  const server=createServer(async(req,res)=>{
    for(const [key,value] of Object.entries(headers))res.setHeader(key,value);
    try{
      const origin=env.PUBLIC_ORIGIN || (hosted?'https://':'http://')+req.headers.host;
      if(!req.url?.startsWith('/') || req.url.startsWith('//'))throw new InputError('Invalid request path.');
      const url=new URL(req.url,origin);
      if(req.method==='GET'&&url.pathname==='/healthz')return send(res,200,{status:'ok',mode:ai.enabled?'gemini':'demo'});
      if(url.pathname.startsWith('/api/')){
        const data=await api(req,res,url,origin);
        if(data.image){
          res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':data.image.length});
          return res.end(data.image);
        }
        return send(res,req.method==='POST'&&url.pathname==='/api/reports'?201:200,data);
      }
      if(!Object.hasOwn(staticFiles,url.pathname) || !['GET','HEAD'].includes(req.method))throw new InputError('Page unavailable.',404);
      const [file,type]=staticFiles[url.pathname];
      const bytes=await readFile(new URL(file,import.meta.url));
      res.writeHead(200,{'Content-Type':type,'Content-Length':bytes.length});
      res.end(req.method==='HEAD'?undefined:bytes);
    }catch(error){
      const status=error instanceof InputError?error.status:500;
      if(status===500)console.error(JSON.stringify({event:'request_failed',name:error.name}));
      if(!res.headersSent)send(res,status,{error:status===500?'CampusLoop could not finish this request. Try again.':error.message});
      else res.end();
    }
  });
  server.requestTimeout=65000;
  server.headersTimeout=20000;
  server.on('close',()=>{if(!deps.repo)repo.close?.();void app?.close();});
  return server;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const app=await makeServer();
  const port=Number(process.env.PORT || 8080);
  app.listen(port,'0.0.0.0',()=>console.info('CampusLoop listening on '+port));
}
