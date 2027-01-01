import * as MLI18N from "./I18n.mjs";
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {LIMITS,validatePackage,validatePng,sha256,PolicyError} from './PackagePolicy.mjs';
import {publication,item,text,idValid,rulesKnown} from './MarketMetadata.mjs';

export const GITHUB_LIMITS=Object.freeze({submissionBytes:15*1024*1024,catalogBytes:1024*1024,items:200,totalBytes:200*1024*1024});
function check(ok,message){if(!ok)throw new PolicyError(message);}
export function githubLogin(value){
  check(typeof value==='string'&&/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(value)&&!value.includes('--'),(MLI18N.t("msg_9d8756638a")));
  return value.toLowerCase();
}
export function githubAuthorId(login){
  const h=createHash('sha256').update('motionlab-github:'+githubLogin(login)).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;
}
function decodeFile(value,max,label){
  check(value&&Number.isSafeInteger(value.bytes)&&value.bytes>0&&value.bytes<=max
    &&typeof value.base64==='string'&&value.base64.length<=Math.ceil(max/3)*4
    &&/^[A-Za-z0-9+/]*={0,2}$/.test(value.base64)&&value.base64.length%4===0
    &&typeof value.sha256==='string'&&/^[a-f0-9]{64}$/.test(value.sha256),(MLI18N.t("msg_4d3ca75afa",{v0:(label)})));
  const data=Buffer.from(value.base64,'base64');
  check(data.length===value.bytes&&data.toString('base64')===value.base64&&sha256(data)===value.sha256,(MLI18N.t("msg_8a3c8f5f44",{v0:(label)})));
  return data;
}
export function validateSubmission(input,accepted=false){
  const bytes=Buffer.from(input);check(bytes.length>0&&bytes.length<=GITHUB_LIMITS.submissionBytes,(MLI18N.t("msg_e54c36341d")));
  let envelope;try{envelope=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new PolicyError((MLI18N.t("msg_4a14362054")));}
  check(envelope?.schema_version===1&&Object.keys(envelope).every(k=>['schema_version','metadata','package','preview'].includes(k)),(MLI18N.t("msg_310e28aa5f")));
  const meta=publication(envelope.metadata,accepted),nick=text(envelope.metadata.nick,2,24,(MLI18N.t("msg_27124a0616")));
  const packageData=decodeFile(envelope.package,LIMITS.packageBytes,(MLI18N.t("msg_fb010b850e"))),previewData=decodeFile(envelope.preview,LIMITS.previewBytes,(MLI18N.t("msg_b376c1d747")));
  const checked=validatePackage(packageData,envelope.package.extension);validatePng(previewData,LIMITS.previewBytes);
  return {meta:{...meta,nick},packageData,previewData,extension:checked.extension,packageSha:checked.sha256,previewSha:sha256(previewData)};
}
export function createSubmission(meta,nick,packageData,extension,previewData){
  const part=(bytes,extra={})=>({bytes:bytes.length,sha256:sha256(bytes),base64:Buffer.from(bytes).toString('base64'),...extra});
  const bytes=Buffer.from(JSON.stringify({schema_version:1,metadata:{...publication(meta),nick:text(nick,2,24,(MLI18N.t("msg_27124a0616")))},package:part(packageData,{extension}),preview:part(previewData)}));
  validateSubmission(bytes);return bytes;
}
export function publicationRecord(checked,identity){
  const login=githubLogin(identity.login);check(Number.isSafeInteger(identity.pr)&&identity.pr>0,(MLI18N.t("msg_c059844ace")));
  check(typeof identity.createdAt==='string'&&Number.isFinite(Date.parse(identity.createdAt)),(MLI18N.t("msg_a8349a7b7c")));
  const m=checked.meta;
  return {id:m.requestId,author_id:githubAuthorId(login),author_nick:m.nick,title:m.title,description:m.description,category:m.category,tags:m.tags,license:m.license,
    extension:checked.extension,package_bytes:checked.packageData.length,package_sha256:checked.packageSha,preview_bytes:checked.previewData.length,preview_sha256:checked.previewSha,
    status:'published',created_at:identity.createdAt,downloads:null,github_login:login,source_pr:identity.pr,popularity:Math.min(1000000,Math.max(0,Number.isSafeInteger(identity.popularity)?identity.popularity:0)),
    package_path:`marketplace/packages/${m.requestId}.${checked.extension}`,preview_path:`marketplace/previews/${m.requestId}.png`};
}
export function githubItem(raw){
  check(raw?.downloads===null,(MLI18N.t("msg_50451db040")));
  const login=githubLogin(raw.github_login);
  check(raw.author_id===githubAuthorId(login)&&Number.isSafeInteger(raw.source_pr)&&raw.source_pr>0
    &&Number.isSafeInteger(raw.popularity)&&raw.popularity>=0&&raw.popularity<=1000000
    &&raw.package_path===`marketplace/packages/${raw.id}.${raw.extension}`&&raw.preview_path===`marketplace/previews/${raw.id}.png`,(MLI18N.t("msg_6caba8cb28")));
  return {...item({...raw,downloads:0}),downloads:null,popularity:raw.popularity,githubLogin:login,sourcePr:raw.source_pr};
}
export function validateCatalog(value){
  check(value?.schema_version===1&&rulesKnown(value.rules_version)&&Array.isArray(value.items)&&value.items.length<=GITHUB_LIMITS.items,(MLI18N.t("msg_2a912d6bc0")));
  check(typeof value.updated_at==='string'&&Number.isFinite(Date.parse(value.updated_at)),(MLI18N.t("msg_a057e840da")));
  const ids=new Set();let total=0;
  for(const raw of value.items){githubItem(raw);check(!ids.has(raw.id),(MLI18N.t("msg_b6530e5da6")));ids.add(raw.id);total+=raw.package_bytes+raw.preview_bytes;}
  check(total<=GITHUB_LIMITS.totalBytes,(MLI18N.t("msg_aed661454a")));return value;
}
export function moderation(value){
  check(value?.schema_version===1&&Array.isArray(value.hidden)&&Array.isArray(value.deleted)&&Array.isArray(value.banned_authors),(MLI18N.t("msg_f66d849fcf")));
  check(value.hidden.length<=1000&&value.deleted.length<=1000&&value.banned_authors.length<=1000
    &&[...value.hidden,...value.deleted].every(idValid),(MLI18N.t("msg_4339cb9b33")));
  return {schema_version:1,hidden:[...new Set(value.hidden)],deleted:[...new Set(value.deleted)],banned_authors:[...new Set(value.banned_authors.map(githubLogin))]};
}
