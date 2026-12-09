import {DatabaseSync} from 'node:sqlite';

export const empty = () => ({reports:{},matches:{},notifications:{},audit:{},limits:{}});
const tables = Object.keys(empty());
const changes = (before,after) => tables.flatMap(table=>Object.entries(after[table])
  .filter(([id,value])=>JSON.stringify(value)!==JSON.stringify(before[table][id]))
  .map(([id,value])=>({table,id,value})));

export class SqliteRepository {
  constructor(path) {
    this.db=new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS records (scope TEXT, kind TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(scope,kind,id))');
  }
  read(scope){
    const state=empty();
    for(const row of this.db.prepare('SELECT kind,id,value FROM records WHERE scope=?').all(scope))
      state[row.kind][row.id]=JSON.parse(row.value);
    return state;
  }
  transact(scope,callback){
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const before=this.read(scope), after=structuredClone(before);
      const result=callback(after);
      const put=this.db.prepare('INSERT INTO records VALUES (?,?,?,?) ON CONFLICT(scope,kind,id) DO UPDATE SET value=excluded.value');
      for(const {table,id,value} of changes(before,after))put.run(scope,table,id,JSON.stringify(value));
      this.db.exec('COMMIT');
      return result;
    } catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  close(){this.db.close();}
}

export class FirestoreRepository {
  constructor(db){this.db=db;}
  collection(scope){return this.db.collection('campusloop').doc(scope).collection('records');}
  hydrate(snapshot){
    const state=empty();
    for(const doc of snapshot.docs){
      const {table,id,value}=doc.data();
      state[table][id]=value;
    }
    return state;
  }
  async read(scope){return this.hydrate(await this.collection(scope).get());}
  async transact(scope,callback){
    const docs=this.collection(scope);
    return this.db.runTransaction(async transaction=>{
      const lock=docs.parent;
      const revision=await transaction.get(lock);
      const before=this.hydrate(await transaction.get(docs)), after=structuredClone(before);
      const result=callback(after);
      const batch=changes(before,after);
      for(const {table,id,value} of batch)transaction.set(docs.doc(table+'_'+id),{table,id,value});
      if(batch.length)transaction.set(lock,{revision:(revision.get('revision') || 0)+1});
      return result;
    });
  }
}
