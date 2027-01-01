import * as MLI18N from "./I18n.mjs";
// Shared input/record schema for both sides of the market.
export const CATEGORIES=Object.freeze(MLI18N.bind({projects:MLI18N.live(function(){return (MLI18N.t("marketProjects"));}),presets:MLI18N.live(function(){return (MLI18N.t("msg_13509166a4"));}),settings:MLI18N.live(function(){return (MLI18N.t("msg_363a1a78fd"));})}));
export const LICENSES=Object.freeze(MLI18N.bind({'CC0-1.0':MLI18N.live(function(){return (MLI18N.t("msg_cafd873665"));}),'CC-BY-4.0':MLI18N.live(function(){return (MLI18N.t("msg_879099411c"));}),'CC-BY-NC-4.0':MLI18N.live(function(){return (MLI18N.t("msg_e01fef490e"));})}));
export const RULES_VERSION='2027-01-01.1';
// A work keeps the rules it was accepted under, so a later change of the rules never hides it.
export const rulesKnown=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}\.\d{1,3}$/.test(value);
export const idValid=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
function assert(ok,message=(MLI18N.t("msg_0056a369e7"))) {if(!ok){const e=new Error(message);e.code='BAD_REQUEST';throw e;}}
export function text(value,min,max,label=(MLI18N.t("msg_a65f42be47"))) {
  assert(typeof value==='string',(MLI18N.t("msg_70f6f71d6e",{v0:(label)})));const result=value.trim();
  assert(result.length>=min&&result.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(result),(MLI18N.t("msg_810162cda0",{v0:(label),v1:(min),v2:(max)})));return result;
}
export function tags(value) {
  assert(Array.isArray(value)&&value.length<=5,(MLI18N.t("msg_2511ec4004")));
  const result=value.map(x=>text(x,1,24,(MLI18N.t("msg_3eb6fed4f9"))).toLowerCase());
  assert(result.every(x=>/^[\p{L}\p{N}_-]+$/u.test(x))&&new Set(result).size===result.length,(MLI18N.t("msg_af25c85b12")));return result;
}
export function publication(value,accepted=false) {
  assert(value&&idValid(value.requestId));
  assert(Object.hasOwn(CATEGORIES,value.category)&&Object.hasOwn(LICENSES,value.license));
  assert(value.rightsConfirmed===true&&(value.rulesVersion===RULES_VERSION||accepted&&rulesKnown(value.rulesVersion)),(MLI18N.t("msg_899f884d02")));
  return {requestId:value.requestId,title:text(value.title,3,80,(MLI18N.t("msg_1ec1dfd8f9"))),description:text(value.description,10,2000,(MLI18N.t("msg_f19283b6ab"))),
    category:value.category,tags:tags(value.tags),license:value.license,rightsConfirmed:true,rulesVersion:value.rulesVersion};
}
export function item(value,allowPrivate=false) {
  assert(value&&idValid(value.id)&&idValid(value.author_id));
  assert((allowPrivate?['pending','published','hidden','deleted']:['published']).includes(value.status));
  assert(Object.hasOwn(CATEGORIES,value.category)&&Object.hasOwn(LICENSES,value.license));
  assert(['json','png','zip'].includes(value.extension)&&Number.isSafeInteger(value.package_bytes)&&value.package_bytes>0&&value.package_bytes<=10*1024*1024
    &&Number.isSafeInteger(value.preview_bytes)&&value.preview_bytes>0&&value.preview_bytes<=512*1024
    &&/^[a-f0-9]{64}$/.test(value.package_sha256)&&/^[a-f0-9]{64}$/.test(value.preview_sha256));
  assert(Number.isSafeInteger(value.downloads)&&value.downloads>=0&&value.downloads<=1e9);
  assert(typeof value.created_at==='string'&&Number.isFinite(Date.parse(value.created_at))&&value.created_at.length<=40);
  return {id:value.id,authorId:value.author_id,author:text(value.author_nick,2,24,(MLI18N.t("msg_27124a0616"))),title:text(value.title,3,80,(MLI18N.t("msg_1ec1dfd8f9"))),
    description:text(value.description,10,2000,(MLI18N.t("msg_f19283b6ab"))),category:value.category,tags:tags(value.tags),license:value.license,status:value.status,
    extension:value.extension,bytes:value.package_bytes,sha256:value.package_sha256,previewBytes:value.preview_bytes,previewSha256:value.preview_sha256,
    downloads:value.downloads,createdAt:value.created_at};
}
export function query(value={}) {
  const result={q:text(value.q??'',0,80,(MLI18N.t("msg_a8df0c4619"))),category:value.category||'',tag:text(value.tag??'',0,24,(MLI18N.t("msg_3eb6fed4f9"))),
    sort:value.sort||'new',page:value.page??0};
  assert(result.category===''||Object.hasOwn(CATEGORIES,result.category));
  assert(['new','popular'].includes(result.sort)&&Number.isSafeInteger(result.page)&&result.page>=0&&result.page<=1000);
  if(result.tag)tags([result.tag]);return result;
}
