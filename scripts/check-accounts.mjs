// Offline integration harness. Requires Node 22.13+ with node:sqlite. No live email or accounts.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker,{totp} from './accounts.mjs';
import '../public/vault-crypto.js';
const db=new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('./accounts.sql',import.meta.url),'utf8'));
const messages=[];
const C=globalThis.LayaCrypt;
export const localEnv={
 DB:{prepare(sql){
  const s=db.prepare(sql);return {bind(...params){return {
   first:()=>s.get(...params),all:()=>({results:s.all(...params)}),run:()=>({meta:s.run(...params)})
  }}}
 },batch:async a=>a.map(x=>x.run())},
 TOTP_KEY:C.key(),ENABLED:'yes',MAIL:{send:async m=>messages.push(m)}
};
export const mailbox=messages;
function seedFrom(base){
 let v=0,l=0,a=[];
 for(const c of base){v=v<<5|'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);l+=5;
 if(l>=8){a.push((v>>>(l-8))&255);l-=8}}
 return new Uint8Array(a)
}
export async function selftest(){
 const clock=Date.now;let now=clock();Date.now=()=>now;
 let n=0;
 async function call(payload,code=200){
  const r=await worker.fetch(new Request('https://local.test/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),localEnv);
  const j=await r.json();assert.equal(r.status,code,payload.op+' returned '+r.status+' '+(j.error||''));n++;return j
 }
 const email='vault-test@example.invalid';
 const start=async()=>{
  const {id,poll,code}=await call({op:'start',email});
  const link=messages.at(-1).text.split('#')[1];
  const req={id,poll};
  await call({op:'poll',id,poll:C.key()},400);
  assert.deepEqual(await call({...req,op:'poll'}),{confirmed:false});
  await call({op:'confirm',link,code:'bad'},400);
  await call({op:'confirm',link,code});
  await call({op:'confirm',link,code},400);
  const j=await call({...req,op:'poll'});return {...req,seed:j.seed}
 };
 assert.equal(await totp(new TextEncoder().encode('12345678901234567890'),1),'287082');
 const first=await start(),seed=seedFrom(first.seed);
 const alice=await C.pair(),bob=await C.pair();
 const auth=(req,device,token)=>({op:'login',id:req.id,poll:req.poll,pub:device.pub,previous:token});
 const pin=()=>totp(seed,Math.floor(now/30000));
 await call({...auth(first,alice),totp:'abc'},400);
 const initial=await call({...auth(first,alice),totp:await pin()});
 const {uid,token}=initial,A={uid,token};
 await call({...auth(first,alice),totp:await pin()},400);
 const root=C.key(),k=await C.aes(C.dec(root));
 const v={test:'private_sample_credentials',members:{[alice.id]:'office'}};
 const data=await C.seal(k,v,uid+'/1');
 const init=await call({...A,version:0,op:'init',box:await C.wrap(root,uid,alice),data});
 assert.deepEqual(v,await C.open(k,init.data,uid+'/1'));
 await assert.rejects(C.open(k,init.data,uid+'/2'));
 await assert.rejects(C.unwrap(init.box,uid,bob));
 await call({...A,op:'save',version:0,data},409);
 // The only trusted device loses a reply, then loses the activation acknowledgement.
 now+=11*60000;
 const renew=async()=>call({...auth(await start(),alice,A.token),op:'renew',totp:await pin()});
 const lost=await renew();assert(lost.pending&&!lost.data);
 await call({...A,op:'read'});
 await call({uid,op:'read',token:lost.token},401);
 now+=6*60000;
 const activate=(token,code=200)=>call({op:'activate',id:alice.id,uid,token},code);
 await activate(lost.token,401);
 const saved=await renew();
 await activate(saved.token);await activate(saved.token);
 await call({...A,op:'read'},401);
 A.token=saved.token;
 assert.equal((await call({...A,op:'read'})).data,data);
 now+=60000;
 const other=await start();assert(!other.seed);
 await call({...auth(other,bob),totp:'bad'},400);
 now+=60000;
 const pending=await call({...auth(other,bob),totp:await pin()});
 const B={uid,token:pending.token};assert(!pending.data&&!pending.box);
 await call({...B,op:'save',version:1,data},400);
 await call({...A,op:'approve',version:1,target:bob.id,box:await C.wrap(root,uid,bob)});
 const granted=await call({...B,op:'read'});
 assert.equal(await C.unwrap(granted.box,uid,bob),root);
 const backupKey=C.key(),backup=await C.backup(backupKey,uid);
 await call({...A,op:'backup',version:1,box:await C.seal(backup.key,root,uid+'/backup'),proof:backup.proof});
 const c=await C.pair(),third=await start();now+=60000;
 const pending3=await call({...auth(third,c),totp:await pin()});
 const D={uid,token:pending3.token};
 assert(!pending3.data);assert.equal(await C.open(backup.key,pending3.backup,uid+'/backup'),root);
 await call({...D,op:'join',version:1,proof:C.key(),box:pending3.backup},400);
 await call({...D,op:'join',version:1,proof:backup.proof,box:await C.wrap(root,uid,c)});
 const next=C.key(),boxes={};
 for(const d of [alice,c])boxes[d.id]=await C.wrap(next,uid,d);
 const newData=await C.seal(await C.aes(C.dec(next)),v,uid+'/2');
 await call({...A,op:'rotate',version:1,target:bob.id,boxes,data:newData});
 await call({...B,op:'read'},401);
 assert(!(await call({...D,op:'read'})).backup);
 now+=11*60000;
 const pendingRemoval=await call({...auth(await start(),c,D.token),op:'renew',totp:await pin()});
 await call({...D,op:'signout'});
 await call({op:'activate',id:c.id,uid,token:pendingRemoval.token},401);
 now+=60000;
 const again=await renew();await activate(again.token);A.token=again.token;
 await call({...D,op:'read'},401);
 assert(!(await call({...A,op:'read'})).devices.some(t=>t.id===c.id));
 const destroy=C.key();
 await call({...A,op:'eraseCode',version:2,digest:await C.digest(destroy)});
 const result=await call({op:'destroy',email,code:destroy});assert.deepEqual(Object.keys(result),['due']);
 await call({...A,op:'save',version:2,data},400);
 await call({...A,op:'cancel',version:2});
 await call({op:'destroy',email,code:destroy},400);
 const row=JSON.stringify(db.prepare('SELECT * FROM la_users').get());
 for(const s of [first.seed,token,root,backupKey,destroy,v.test])assert(!row.includes(s));
 await call({...A,op:'delete',version:2,confirm:'ERASE'});
 let sweep;worker.scheduled(null,localEnv,{waitUntil:p=>sweep=p});await sweep;
 assert.equal(db.prepare('select count(*) n from la_users').get().n,1);
 now+=73*3600000;
 worker.scheduled(null,localEnv,{waitUntil:p=>sweep=p});await sweep;
 await call({...A,op:'read'},401);
 assert.equal(db.prepare('select count(*) n from la_users').get().n,0);
 Date.now=clock;
 console.log('Vault integration OK · '+n+' API assertions · no network used');
}
if(process.argv[1]?.endsWith('check-accounts.mjs'))await selftest();
