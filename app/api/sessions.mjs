import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {InputError} from '../models.mjs';

const equal=(a,b)=>{
  const left=Buffer.from(a),right=Buffer.from(b);
  return left.length===right.length && timingSafeEqual(left,right);
};
export function sessions({secret= randomUUID(), cloud, authenticate, staffToken}){
  const sign=id=>createHmac('sha256',secret).update(id).digest('base64url');
  return {
    ip(address){return sign('ip:'+address);},
    staff(request){
      return Boolean(staffToken && equal(request.headers['x-staff-token'] || '',staffToken));
    },
    async identity(request,response){
      if(authenticate){
        if(!request.headers.authorization?.startsWith('Bearer '))throw new InputError('Sign in to use the campus board.',401);
        try{return {user:await authenticate(request.headers.authorization.slice(7)),scope:'campus'};}
        catch{throw new InputError('Your sign-in is invalid or expired.',401);}
      }
      const match=request.headers.cookie?.match(/(?:^|; )campusloop=([a-f0-9-]{36})\.([\w-]{43})(?:;|$)/);
      const valid=match && equal(sign(match[1]),match[2]);
      const id=valid?match[1]:randomUUID();
      if(!valid)response.setHeader('Set-Cookie','campusloop='+id+'.'+sign(id)+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400'+(cloud?'; Secure':''));
      return {scope:'demo-'+id,user:request.headers['x-demo-persona']==='finder'?'finder':'reporter',fresh:!valid};
    }
  };
}
