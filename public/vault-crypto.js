// Vault protocol v1. The private ECDH handle never leaves IndexedDB / Web Crypto.
(() => {
'use strict';
const bytes=x=>new TextEncoder().encode(x),utf=x=>new TextDecoder('utf-8',{fatal:true}).decode(x);
const web=globalThis.crypto?.subtle, rand=(n=32)=>crypto.getRandomValues(new Uint8Array(n));
function enc(arr){
 const v=new Uint8Array(arr);let out='';
 for(let i=0;i<v.length;i+=16384)out+=String.fromCharCode(...v.subarray(i,i+16384));
 return btoa(out).replaceAll('/','_').replaceAll('+','-').replace(/=+$/,'')
}
const dec=x=>Uint8Array.from(atob(x.replaceAll('_','/').replaceAll('-','+')),v=>v.charCodeAt(0));
const digest=async v=>enc(await web.digest('SHA-256',bytes(v)));
const aes=raw=>web.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
const localKey=()=>web.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
async function seal(k,value,context){
 const iv=rand(12),body=await web.encrypt({name:'AES-GCM',iv,additionalData:bytes('Layaider/1/'+context)},k,bytes(JSON.stringify(value)));
 const all=new Uint8Array(12+body.byteLength);all.set(iv);all.set(new Uint8Array(body),12);return enc(all)
}
async function open(k,box,context){
 try{const v=dec(box);return JSON.parse(utf(await web.decrypt({name:'AES-GCM',iv:v.slice(0,12),additionalData:bytes('Layaider/1/'+context)},k,v.slice(12))))}
 catch{throw Error('Unable to unlock this record. Check the device, backup key and latest revision.')}
}
async function pair(){
 const p=await web.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
 const pub=enc(await web.exportKey('raw',p.publicKey));return {pub,id:await digest(pub),priv:p.privateKey}
}
async function derive(secret,uid,info){
 const hk=await web.importKey('raw',secret,'HKDF',false,['deriveBits']);
 return new Uint8Array(await web.deriveBits({name:'HKDF',hash:'SHA-256',salt:bytes(uid),info:bytes('Layaider/1/'+info)},hk,256))
}
async function shared(priv,pub,uid,id){
 const point=await web.importKey('raw',dec(pub),{name:'ECDH',namedCurve:'P-256'},false,[]);
 const bits=await web.deriveBits({name:'ECDH',public:point},priv,256);
 return aes(await derive(bits,uid,'device/'+id))
}
async function wrap(raw,uid,d){
 if(await digest(d.pub)!==d.id)throw Error('Device fingerprint mismatch.');
 const ep=await pair(),k=await shared(ep.priv,d.pub,uid,d.id);
 return ep.pub+await seal(k,raw,uid+'/'+d.id)
}
async function unwrap(box,uid,d){
 const k=await shared(d.priv,box.slice(0,87),uid,d.id);
 return open(k,box.slice(87),uid+'/'+d.id)
}
async function backup(code,uid){
 if(!/^[\w-]{43}$/.test(code))throw Error('Enter the full vault backup key.');
 return {key:await aes(await derive(dec(code),uid,'backup')),proof:enc(await derive(dec(code),uid,'proof'))}
}
globalThis.LayaCrypt=Object.freeze({key:()=>enc(rand()),localKey,aes,seal,open,pair,wrap,unwrap,digest,backup,dec,enc});
})();
