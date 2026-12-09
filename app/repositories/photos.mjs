import {mkdir,writeFile,readFile,unlink} from 'node:fs/promises';
import {join} from 'node:path';

export class LocalPhotos {
  constructor(folder){this.folder=folder;}
  async put(id,bytes){await mkdir(this.folder,{recursive:true});await writeFile(join(this.folder,id+'.jpg'),bytes,{flag:'wx'});}
  async get(id){return readFile(join(this.folder,id+'.jpg'));}
  async remove(id){await unlink(join(this.folder,id+'.jpg'));}
}
export class CloudPhotos {
  constructor(bucket){this.bucket=bucket;}
  file(id){return this.bucket.file('campusloop/'+id+'.jpg');}
  async put(id,bytes){await this.file(id).save(bytes,{resumable:false,contentType:'image/jpeg',preconditionOpts:{ifGenerationMatch:0}});}
  async get(id){const [bytes]=await this.file(id).download();return bytes;}
  async remove(id){await this.file(id).delete({ignoreNotFound:true});}
}
