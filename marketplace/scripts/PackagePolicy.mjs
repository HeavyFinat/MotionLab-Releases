import * as MLI18N from "./I18n.mjs";
// Canonical policy, bundled unchanged into the desktop and the Edge Function.
// This module never executes package data.
import { deflateRawSync, inflateRawSync, inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';

export const LIMITS = Object.freeze({
  packageBytes: 10 * 1024 * 1024, expandedBytes: 32 * 1024 * 1024,
  fileBytes: 2 * 1024 * 1024, previewBytes: 512 * 1024,
  entries: 128, ratio: 100, pixels: 2048 * 2048, side: 2048,
  rulesVersion: '2027-01-01.1',
});
export class PolicyError extends Error {
  constructor(message) { super(message); this.code = 'INVALID_PACKAGE'; }
}
function check(ok, message) { if (!ok) throw new PolicyError(message); }
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const CRC_TABLE=Uint32Array.from({length:256},(_,value)=>{let n=value;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0;});
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ b) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}
const AE_FORMS = Object.freeze({ aep: 'Egg!', ffx: 'FaFX' });
const aeForm = name => AE_FORMS[extension(name)];
// Footage of an AEP project. Nothing here is ever decoded by the app: the start of the file must only match its type.
const ascii = (b, from, to) => b.toString('latin1', from, to);
const isJpg = b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const MEDIA = new Map(Object.entries({
  jpg: isJpg, jpeg: isJpg,
  mp4: b => ascii(b, 4, 8) === 'ftyp',
  mov: b => ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(ascii(b, 4, 8)),
  mp3: b => ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2),
  wav: b => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE',
}));
const extension = name => name.split('.').pop().toLowerCase();
const hasProject = files => files.some(file => extension(file.name) === 'aep');
// Everything but JSON is limited by the package and unpacked totals; a PNG outside a project has its own cap.
export const fileLimit = name => extension(name) === 'json' ? LIMITS.fileBytes : LIMITS.expandedBytes;
export function safeName(name, directory = false) {
  check(typeof name === 'string' && name.length > 0 && name.length <= 160,
    (MLI18N.t("msg_d1727ed79a")));
  const value = directory && name.endsWith('/') ? name.slice(0, -1) : name;
  const parts = value.split('/');
  check(parts.length <= 6 && value === value.normalize('NFC')
    && parts.every(p => /^[\p{L}\p{Nd}_(\[#-][\p{L}\p{Nd} _.,+&()\[\]#!=@~'’–-]{0,63}$/u.test(p)
    && !/[. ]$/.test(p) && !p.includes('..')
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(p)),
  (MLI18N.t("msg_a8daf9a785",{name:value})));
  if (!directory) check(/\.(json|png|aep|ffx|jpe?g|mp4|mov|mp3|wav)$/i.test(value),
    (MLI18N.t("msg_6988a5e82b",{name:value})));
  return value;
}

export function validateJson(bytes, budget = null) {
  check(bytes.length > 0 && bytes.length <= LIMITS.fileBytes, (MLI18N.t("msg_f9e66b78d4")));
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new PolicyError((MLI18N.t("msg_f8fc02c429"))); }
  check(data && !Array.isArray(data) && typeof data === 'object'
    && data.motionlab_market === 1 && ['preset', 'settings'].includes(data.kind)
    && data.values && typeof data.values === 'object' && !Array.isArray(data.values)
    && Object.keys(data).every(k => ['motionlab_market', 'kind', 'values'].includes(k)),
  (MLI18N.t("msg_9ccb286973")));
  let nodes = 0;
  function walk(value, depth) {
    check(++nodes <= 5000 && depth <= 8, (MLI18N.t("msg_b8ee948b44")));
    if(budget){budget.jsonNodes++;check(budget.jsonNodes<=20000,(MLI18N.t("msg_ea6154b83d")));}
    if (value === null || typeof value === 'boolean') return;
    if (typeof value === 'number') { check(Number.isFinite(value) && Math.abs(value) <= 1e9, (MLI18N.t("msg_93fe35102d"))); return; }
    if (typeof value === 'string') { check(value.length <= 2000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value), (MLI18N.t("msg_2d3665a9e4"))); return; }
    check(typeof value === 'object', (MLI18N.t("msg_b7d66bffc3")));
    for (const [key, child] of Object.entries(value)) {
      check(/^[A-Za-z0-9_-]{1,64}$/.test(key)
        && !/^(?:__proto__|prototype|constructor|script|expression|code|eval|command)$/i.test(key),
      (MLI18N.t("msg_b7ac75e817")));
      walk(child, depth + 1);
    }
  }
  walk(data.values, 0);
  return data;
}

export function validatePng(input, maxBytes = LIMITS.fileBytes, budget = null) {
  const b = Buffer.from(input);
  check(b.length >= 45 && b.length <= maxBytes
    && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), (MLI18N.t("msg_0e695e2973")));
  let pos = 8, width = 0, height = 0, channels = 0, ended = false, idatEnded = false;
  const chunks = [];
  let chunkCount = 0, hasPalette = false, colorType = -1;
  const allowed = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM', 'pHYs']);
  while (pos + 12 <= b.length) {
    check(++chunkCount <= 2048, (MLI18N.t("msg_e547e3e258")));
    const size = b.readUInt32BE(pos), type = b.toString('ascii', pos + 4, pos + 8);
    check(size <= maxBytes && pos + 12 + size <= b.length && allowed.has(type), (MLI18N.t("msg_2645374778")));
    check(crc32(b.subarray(pos + 4, pos + 8 + size)) === b.readUInt32BE(pos + 8 + size), (MLI18N.t("msg_0a52b7e890")));
    if (type === 'IHDR') {
      check(pos === 8 && size === 13, (MLI18N.t("msg_d3efa14cf9")));
      width = b.readUInt32BE(pos + 8); height = b.readUInt32BE(pos + 12);
      colorType = b[pos + 17]; channels = ({0:1,2:3,3:1,4:2,6:4})[colorType];
      check(width > 0 && height > 0 && width <= LIMITS.side && height <= LIMITS.side
        && width * height <= LIMITS.pixels && b[pos + 16] === 8 && channels
        && b[pos + 18] === 0 && b[pos + 19] === 0 && b[pos + 20] === 0,
      (MLI18N.t("msg_e152ae1b6b")));
    } else check(width > 0, (MLI18N.t("msg_fdb3894937")));
    if (type === 'PLTE') { check(!chunks.length && !hasPalette && size > 0 && size <= 768 && size % 3 === 0, (MLI18N.t("msg_4c60290c6e"))); hasPalette = true; }
    if (type === 'IDAT') { check(!idatEnded && (colorType !== 3 || hasPalette), (MLI18N.t("msg_4d162cad5f"))); chunks.push(b.subarray(pos + 8, pos + 8 + size)); }
    else if (chunks.length) idatEnded = true;
    pos += 12 + size;
    if (type === 'IEND') { check(size === 0 && pos === b.length && chunks.length > 0, (MLI18N.t("msg_cc7943f64c"))); ended = true; break; }
  }
  check(ended, (MLI18N.t("msg_333c5e3247")));
  const expected = height * (1 + width * channels);
  if(budget){budget.decoded+=expected;check(budget.decoded<=LIMITS.expandedBytes,(MLI18N.t("msg_bc267e54cb")));}
  let decoded;
  try { decoded = inflateSync(Buffer.concat(chunks), { maxOutputLength: expected }); }
  catch { throw new PolicyError((MLI18N.t("msg_cd51807cd6"))); }
  check(decoded.length === expected, (MLI18N.t("msg_5dbadf15e3")));
  for (let y = 0; y < height; y++) check(decoded[y * (1 + width * channels)] <= 4, (MLI18N.t("msg_a2d70cc1ad")));
  return { width, height, decodedBytes:expected };
}

function validateAe(bytes, form) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  check(b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFX' && b.toString('latin1', 8, 12) === form
    && b.readUInt32BE(4) >= 4 && b.readUInt32BE(4) + 8 <= b.length, (MLI18N.t("marketAeDamaged")));
}

function validateFile(name, bytes, budget, project = false) {
  safeName(name);
  check(bytes.length <= LIMITS.expandedBytes, (MLI18N.t("marketAeTooLarge")));
  if (aeForm(name)) return validateAe(bytes, aeForm(name));
  const media = MEDIA.get(extension(name));
  if (media) {
    check(project, (MLI18N.t("marketMediaNeedsProject")));
    return check(bytes.length >= 12 && media(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)), (MLI18N.t("marketMediaDamaged",{name})));
  }
  // Footage from Photoshop or a camera is larger and carries metadata the strict preview check refuses.
  if (project && extension(name) === 'png') return check(ascii(Buffer.from(bytes), 0, 8) === '\x89PNG\r\n\x1a\n', (MLI18N.t("marketMediaDamaged",{name})));
  check(bytes.length > 0 && bytes.length <= LIMITS.fileBytes, (MLI18N.t("msg_9123392eed")));
  return name.toLowerCase().endsWith('.json') ? validateJson(bytes,budget) : validatePng(bytes,LIMITS.fileBytes,budget);
}

// Deliberately small ZIP32 subset: stored/deflate, no encryption, links, nested archives or ZIP64.
export function unpackZip(input) {
  const b = Buffer.from(input);
  check(b.length >= 22 && b.length <= LIMITS.packageBytes, (MLI18N.t("msg_59bfb6c889")));
  let end = -1;
  for (let p = b.length - 22; p >= Math.max(0, b.length - 65557); p--) {
    if (b.readUInt32LE(p) === 0x06054b50 && p + 22 + b.readUInt16LE(p + 20) === b.length) { end = p; break; }
  }
  check(end >= 0 && b.readUInt16LE(end + 4) === 0 && b.readUInt16LE(end + 6) === 0, (MLI18N.t("msg_0af9a6eebd")));
  const count = b.readUInt16LE(end + 10), centralSize = b.readUInt32LE(end + 12), central = b.readUInt32LE(end + 16);
  check(count > 0 && count <= LIMITS.entries && count === b.readUInt16LE(end + 8)
    && central + centralSize === end, (MLI18N.t("msg_3cef936993")));
  let pos = central, expanded = 0;
  const seen = new Map(), files = [], ranges = [], budget={decoded:0,jsonNodes:0};
  for (let n = 0; n < count; n++) {
    check(pos + 46 <= end && b.readUInt32LE(pos) === 0x02014b50, (MLI18N.t("msg_0342d72ab2")));
    const flags = b.readUInt16LE(pos + 8), method = b.readUInt16LE(pos + 10), crc = b.readUInt32LE(pos + 16);
    const compressed = b.readUInt32LE(pos + 20), size = b.readUInt32LE(pos + 24), len = b.readUInt16LE(pos + 28);
    const extra = b.readUInt16LE(pos + 30), comment = b.readUInt16LE(pos + 32), attrs = b.readUInt32LE(pos + 38), start = b.readUInt32LE(pos + 42);
    check(pos + 46 + len + extra + comment <= end && len > 0 && b.readUInt16LE(pos + 34) === 0
      && (flags & ~0x080e) === 0 && [0, 8].includes(method) && size !== 0xffffffff && compressed !== 0xffffffff,
    (MLI18N.t("msg_8e185b9605")));
    const rawName = b.subarray(pos + 46, pos + 46 + len);
    let name;
    try { name = new TextDecoder('utf-8', {fatal:true}).decode(rawName); } catch { throw new PolicyError((MLI18N.t("msg_26613e467c"))); }
    const directory = name.endsWith('/'); safeName(name, directory);
    const key = (directory ? name.slice(0, -1) : name).toLowerCase();
    check(!seen.has(key), (MLI18N.t("msg_6e0e847e70"))); seen.set(key, directory);
    const unixType = (attrs >>> 16) & 0xf000;
    check([0, directory ? 0x4000 : 0x8000].includes(unixType) && !(attrs & 0x400), (MLI18N.t("msg_b43ac3c3b3")));
    check(size <= fileLimit(name) && (directory ? size === 0 : size > 0)
      && size <= Math.max(1, compressed) * LIMITS.ratio, (MLI18N.t("msg_598ee1cc4b")));
    expanded += size; check(expanded <= LIMITS.expandedBytes, (MLI18N.t("msg_48194c8722")));
    check(start + 30 <= central && b.readUInt32LE(start) === 0x04034b50
      && b.readUInt16LE(start + 6) === flags && b.readUInt16LE(start + 8) === method, (MLI18N.t("msg_b589cc3209")));
    const localLen = b.readUInt16LE(start + 26), localExtra = b.readUInt16LE(start + 28), from = start + 30 + localLen + localExtra;
    check(localLen === len && b.subarray(start + 30, start + 30 + localLen).equals(rawName)
      && from + compressed <= central, (MLI18N.t("msg_9c64fd1ba7")));
    let stop = from + compressed;
    if (flags & 8) {
      if (stop + 4 <= central && b.readUInt32LE(stop) === 0x08074b50) stop += 4;
      check(stop + 12 <= central && b.readUInt32LE(stop) === crc && b.readUInt32LE(stop + 4) === compressed
        && b.readUInt32LE(stop + 8) === size, (MLI18N.t("msg_bbc787b1d7"))); stop += 12;
    } else check(b.readUInt32LE(start + 14) === crc && b.readUInt32LE(start + 18) === compressed
      && b.readUInt32LE(start + 22) === size, (MLI18N.t("msg_673b2accec")));
    ranges.push([start, stop]);
    let bytes;
    try { bytes = method === 0 ? b.subarray(from, from + compressed)
      : inflateRawSync(b.subarray(from, from + compressed), {maxOutputLength: Math.max(1, size)}); }
    catch { throw new PolicyError((MLI18N.t("msg_8fb0a2f2a8"))); }
    check(bytes.length === size && crc32(bytes) === crc, (MLI18N.t("msg_6c85b9c374")));
    if (!directory) files.push({ name, bytes });
    pos += 46 + len + extra + comment;
  }
  check(pos === end && files.length > 0, (MLI18N.t("msg_c263f8e9c4")));
  const project = hasProject(files);
  for (const file of files) validateFile(file.name, file.bytes, budget, project);
  ranges.sort((a, z) => a[0] - z[0]);
  let cursor = 0;
  for (const [start, stop] of ranges) { check(start === cursor && stop > start, (MLI18N.t("msg_4c10cf2b67"))); cursor = stop; }
  check(cursor === central, (MLI18N.t("msg_bfbbc82ba8")));
  for (const [name] of seen) {
    const parts = name.split('/'); parts.pop();
    while (parts.length) { check(seen.get(parts.join('/')) !== false, (MLI18N.t("msg_1beeb64918"))); parts.pop(); }
  }
  return files;
}

export function validatePackage(bytes, extension) {
  check(bytes.length > 0 && bytes.length <= LIMITS.packageBytes, (MLI18N.t("msg_7c52653374")));
  const ext = String(extension).toLowerCase();
  check(['json', 'png', 'zip'].includes(ext), (MLI18N.t("msg_4966aa6ec9")));
  const files = ext === 'zip' ? unpackZip(bytes) : (validateFile(`project.${ext}`, bytes), [{name:`project.${ext}`, bytes:Buffer.from(bytes)}]);
  return { files, sha256:sha256(bytes), bytes:bytes.length, extension:ext };
}

export function makeZip(files) {
  check(files.length > 0 && files.length <= LIMITS.entries, (MLI18N.t("msg_b96310efbb")));
  const local = [], central = [], project = hasProject(files); let offset = 0;
  for (const file of files) {
    validateFile(file.name, file.bytes, null, project);
    const packed = deflateRawSync(file.bytes), deflate = packed.length < file.bytes.length && file.bytes.length <= packed.length * LIMITS.ratio;
    const data = deflate ? packed : file.bytes, method = deflate ? 8 : 0;
    const name = Buffer.from(file.name), crc = crc32(file.bytes), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6); head.writeUInt16LE(method, 8);
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(file.bytes.length, 22); head.writeUInt16LE(name.length, 26);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x800, 8); entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(file.bytes.length, 24);
    entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    local.push(head, name, data); central.push(entry, name); offset += head.length + name.length + data.length;
    check(offset <= LIMITS.packageBytes, (MLI18N.t("msg_ae2d9d7d8b")));
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  const result = Buffer.concat([...local, directory, end]); validatePackage(result, 'zip'); return result;
}
