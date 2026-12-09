import {mkdir, readFile, writeFile, copyFile} from 'node:fs/promises';
import {resolve} from 'node:path';

const files = [
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/style.css', 'style.css', 'text/css; charset=utf-8'],
  ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ['/match.js', 'match.js', 'text/javascript; charset=utf-8'],
];
const read = async file => readFile(resolve(file), 'utf8');
const assets = Object.fromEntries(await Promise.all(files.map(async ([url,file,type]) =>
  [url,{type,body:await read('dist/'+file)}])));
const logic = await read('dist/match.js');
const worker = await read('worker/index.mjs');

await mkdir('dist/server',{recursive:true});
await mkdir('dist/.openai',{recursive:true});
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
await writeFile('dist/server/index.js', 'const assets = '+JSON.stringify(assets)+';\n'+logic+'\n'+
  worker.replace("import Loop from '../dist/match.js';", ''));
