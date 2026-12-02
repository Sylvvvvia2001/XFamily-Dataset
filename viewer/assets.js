// Unpack the immutable scene and motion payloads at their original URLs.
import {createAssetCache} from './asset-cache.js?v=1';
const originalFetch = globalThis.fetch.bind(globalThis);
const root = new URL('../', import.meta.url);
export const fast = new URLSearchParams(location.search).get('detail') !== 'full';

const storage = createAssetCache('xfamily-playback-bytes-v1');
const inFlight = new Map();
// On a write-denied/quota-limited browser keep a small handover window so a
// foreground loader can consume exactly the bytes a prefetch just received.
const volatileFiles = new Map();
let volatileBytes = 0;
function keepVolatile(key, blob) {
  const limit = 32 * 1024 * 1024;
  if (blob.size > limit) return;
  while (volatileBytes + blob.size > limit) {
    const oldest = volatileFiles.keys().next().value;
    volatileBytes -= volatileFiles.get(oldest).size;
    volatileFiles.delete(oldest);
  }
  volatileFiles.set(key, blob);
  volatileBytes += blob.size;
}

async function download(url, signal, reportBytes, immutable = false, verify) {
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw signal.reason;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, {once:true});
    let timer;
    function resetTimer() {
      clearTimeout(timer);
      timer = setTimeout(abort, 40000);
    }
    try {
      resetTimer();
      const response = await originalFetch(url, {signal:controller.signal, cache:attempt ? 'reload' : immutable ? 'force-cache' : 'no-cache'});
      if (!response.ok) throw Error('HTTP ' + response.status);
      const reader = response.body.getReader(), chunks = [];
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        resetTimer();
        chunks.push(value);
        if (reportBytes) window.houseStartup?.received(value.byteLength);
      }
      const blob = new Blob(chunks, {type:response.headers.get('Content-Type') || ''});
      if (verify) await verify(blob);
      return blob;
    } catch (e) {
      if (signal?.aborted || attempt === 2) throw Error('Could not download ' + url.pathname.split('/').pop() + ' (' + e.message + ').');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
}
// Pack and image names are prefixes of the wire SHA-256. Daily object names
// hash the uncompressed data; check that digest once, before storing the gzip.
function contentIdentity(url) {
  const match = url.pathname.match(/\/payload\/([a-f0-9]{32})\.pack$/) ||
    url.pathname.match(/\/images\/([a-f0-9]{32})\.webp$/) ||
    url.pathname.match(/\/objects\/[a-f0-9]{2}\/([a-f0-9]{64})\.gz$/);
  return match?.[1];
}

async function verifiedBlob(blob, digest) {
  const raw = digest.length === 64
    ? await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : await blob.arrayBuffer();
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  const hash = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
  if (!hash.startsWith(digest)) throw Error('File contents do not match ' + digest);
}

function readImmutable(url, signal, reportBytes, digest, isManifest = false) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  // A cancelling consumer must not abort an identical active request from
  // the renderer or prefetch. A completed read can warm the cache for either.
  const key = url.origin + url.pathname;
  let job = inFlight.get(key);
  if (!job) {
    job = (async () => {
      const hit = volatileFiles.get(key) || await storage.read(key);
      if (hit) {
        if (reportBytes) window.houseStartup?.reused?.(hit.size);
        return hit;
      }
      const verify = digest && globalThis.crypto?.subtle
        ? blob => verifiedBlob(blob, digest)
        : isManifest ? async blob => { JSON.parse(await blob.text()); } : undefined;
      const blob = await download(url, undefined, reportBytes, true, verify);
      if (verify && !await storage.write(key, blob)) keepVolatile(key, blob);
      return blob;
    })().finally(() => inFlight.delete(key));
    inFlight.set(key, job);
  }
  if (!signal) return job;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, {once:true});
    job.then(value => {signal.removeEventListener('abort', abort); resolve(value);},
      err => {signal.removeEventListener('abort', abort); reject(err);});
  });
}

function packedPart(url, signal) {
  const digest = contentIdentity(url);
  return digest ? readImmutable(url, signal, true, digest) : download(url, signal, true);
}

export async function getImmutableImage(input, signal) {
  const url = new URL(input, location.href);
  const imageRoot = new URL('images/', root);
  const digest = contentIdentity(url);
  if (url.origin !== imageRoot.origin || !url.pathname.startsWith(imageRoot.pathname) ||
      !url.pathname.endsWith('.webp') || !digest) throw Error('Expected a content-addressed WebP image URL');
  const blob = await readImmutable(url, signal, true, digest);
  return blob.type === 'image/webp' ? blob : blob.slice(0, blob.size, 'image/webp');
}

const [index, catalog] = await Promise.all(['packed.json?v=people-1','cohort.json?v=people-1'].map(
  async name => JSON.parse(await (await download(new URL(name, root))).text())
));
const freshLocal = root.pathname.endsWith('/simulation/cohort-pages/site/') && catalog.store === '../rebuild/store/';
if (freshLocal) {
  const status=await originalFetch(new URL('../rebuild/status.json',root),{cache:'no-store'}).then(r=>r.json());
  const {rebuiltDays}=await import(new URL('../local-review.js',root));
  catalog.days=rebuiltDays(status.days);
  const transferBase=new URL('../../house-day-pipeline/transfer-review/',root);
  const res=await originalFetch(new URL('published.json',transferBase),{cache:'no-store'});
  if(res.ok){
    const publication=await res.json();
    const reachIndex=await originalFetch(new URL('activity-reach/published.json',transferBase),{cache:'no-store'});
    const reach=reachIndex.ok?await reachIndex.json():{};
    for(const day of catalog.days){
      const id=day.participant+'@'+day.date;
      if(day.pack?.sha256 && publication.days[id]===day.pack.sha256){
        day.transferFit=new URL('days/'+day.participant+'/'+day.date+'.json',transferBase).href;
        day.transferFitDigest=publication.patches?.[id];
        if(reach[id]?.base===day.transferFitDigest){
          day.episodeReach=new URL('activity-reach/days/'+day.participant+'/'+day.date+'.json.gz',transferBase).href;
          day.episodeReachDigest=reach[id].digest;
        }
      }
    }
  }
}
const store = new URL(catalog.store,root), activeManifests = new Map();
async function remoteEntry(key,signal) {
  const [,who,date,...tail] = key.split('/');
  const id = who+'/'+date;
  const day=catalog.days.find(d=>d.participant===who && d.date===date);
  if (!day) return null;
  const dayStore=day.store?new URL(day.store,root):store;
  if (!activeManifests.has(id)) {
    const url = new URL(day.manifest || ('days/' + id + '.json'), dayStore);
    const pinned = url.origin === 'https://raw.githubusercontent.com' && /^\/[^/]+\/[^/]+\/[a-f0-9]{40}\//.test(url.pathname);
    const manifest = pinned ? readImmutable(url, undefined, false, null, true) : download(url, signal);
    activeManifests.set(id, manifest.then(b=>b.text()).then(JSON.parse).catch(e=>{activeManifests.delete(id);throw e;}));
  }
  const item = (await activeManifests.get(id))[tail.join('/')];
  if (!item) return null;
  return item.site ? index[item.site] : {type:item.type,bytes:item.bytes,parts:[new URL(item.key,dayStore).href]};
}
function entryFor(key, signal) {
  return key?.startsWith('cohort/') ? remoteEntry(key, signal)
    : key && ((fast && index['compact/' + key]) || index[key]);
}

export async function prefetchPackedAsset(input) {
  if (!globalThis.crypto?.subtle || !await storage.writable()) return;
  const url = new URL(input, location.href);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return;
  const key = decodeURIComponent(url.pathname.slice(root.pathname.length));
  const entry = await entryFor(key);
  for (const part of entry?.parts || []) {
    const target = new URL(part, root), digest = contentIdentity(target);
    if (!digest || !await storage.writable()) return;
    if (await storage.has(target.origin + target.pathname)) continue;
    // Prefetch one part at a time; foreground reads can join it immediately.
    await readImmutable(target, undefined, true, digest);
  }
}

globalThis.fetch = async function(input, init) {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  const key = url.origin === root.origin && url.pathname.startsWith(root.pathname)
    ? decodeURIComponent(url.pathname.slice(root.pathname.length)) : null;
  if (key && /^images\/[a-f0-9]{32}\.webp$/.test(key)) {
    const request = input instanceof Request ? input : undefined;
    const method = (init?.method || request?.method || 'GET').toUpperCase();
    const headers = new Headers(init?.headers || request?.headers);
    const mode = init?.cache || request?.cache;
    if (method === 'GET' && !headers.has('range') && !headers.has('authorization') &&
        !headers.has('if-none-match') && !headers.has('if-modified-since') &&
        !['reload','no-store','only-if-cached'].includes(mode) && !url.search &&
        (init?.credentials || request?.credentials) !== 'include' && !(init?.integrity || request?.integrity)) {
      const blob = await getImmutableImage(url, init?.signal || request?.signal);
      return new Response(blob, {headers:{'Content-Type':'image/webp', 'Content-Length':String(blob.size)}});
    }
    return originalFetch(input, init);
  }
  if((freshLocal||catalog.complete===true) && key==='viewer/day-catalog.json'){
    const days={},additionalDates=[];
    for(const day of catalog.days) if(days[day.participant])additionalDates.push(day);else days[day.participant]=day;
    return Response.json({days,additionalDates});
  }
  const entry = await entryFor(key, init?.signal);
  if (!entry) return originalFetch(input, init);
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const parts = await Promise.all(entry.parts.map(p => packedPart(new URL(p, root), signal)));
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream('gzip'));
  if (key === 'viewer/day-catalog.json') {
    const original = await new Response(stream).json();
    const replacements=new Map(catalog.days.map(d=>[d.participant+'@'+d.date,d]));
    const days=Object.fromEntries(Object.entries(original.days).map(([w,d])=>{const k=w+'@'+d.date,v=replacements.get(k)||d;replacements.delete(k);return [w,v]}));
    const additionalDates=original.additionalDates.map(d=>{const k=d.participant+'@'+d.date,v=replacements.get(k)||d;replacements.delete(k);return v});
    return Response.json({...original,days,additionalDates:[...additionalDates,...replacements.values()]});
  }
  return new Response(stream, {headers:{'Content-Type':entry.type, 'Content-Length':String(entry.bytes)}});
};

if(catalog.store==='../store/' && root.pathname.endsWith('/simulation/cohort-pages/site/')){
  const {installWakeReplays}=await import(new URL('../waking/playback.js?v=3',root));
  await installWakeReplays(root);
}
