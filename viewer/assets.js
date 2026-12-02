// Unpack the immutable scene and motion payloads at their original URLs.
const originalFetch = globalThis.fetch.bind(globalThis);
const root = new URL('../', import.meta.url);
export const fast = new URLSearchParams(location.search).get('detail') !== 'full';

async function download(url, signal, reportBytes) {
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
      const response = await originalFetch(url, {signal:controller.signal, cache:attempt ? 'reload' : url.pathname.endsWith('/cohort.json') ? 'no-cache' : 'default'});
      if (!response.ok) throw Error('HTTP ' + response.status);
      const reader = response.body.getReader(), chunks = [];
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        resetTimer();
        chunks.push(value);
        if (reportBytes) window.houseStartup?.received(value.byteLength);
      }
      return new Blob(chunks);
    } catch (e) {
      if (signal?.aborted || attempt === 2) throw Error('Could not download ' + url.pathname.split('/').pop() + ' (' + e.message + ').');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
}
const index = JSON.parse(await (await download(new URL('packed.json?v=people-1', root))).text());
const catalog = await download(new URL('cohort.json?v=people-1',root)).then(b=>b.text()).then(JSON.parse);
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
  if (!activeManifests.has(id)) activeManifests.set(id,download(new URL(day.manifest||('days/'+id+'.json'),dayStore),signal).then(b=>b.text()).then(JSON.parse).catch(e=>{activeManifests.delete(id);throw e;}));
  const item = (await activeManifests.get(id))[tail.join('/')];
  if (!item) return null;
  return item.site ? index[item.site] : {type:item.type,bytes:item.bytes,parts:[new URL(item.key,dayStore).href]};
}
globalThis.fetch = async function(input, init) {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  const key = url.origin === root.origin && url.pathname.startsWith(root.pathname)
    ? decodeURIComponent(url.pathname.slice(root.pathname.length)) : null;
  if((freshLocal||catalog.complete===true) && key==='viewer/day-catalog.json'){
    const days={},additionalDates=[];
    for(const day of catalog.days) if(days[day.participant])additionalDates.push(day);else days[day.participant]=day;
    return Response.json({days,additionalDates});
  }
  const cohortDay = key?.startsWith("cohort/");
  const entry = cohortDay ? await remoteEntry(key,init?.signal) : key && ((fast && index['compact/' + key]) || index[key]);
  if (!entry) return originalFetch(input, init);
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const parts = await Promise.all(entry.parts.map(p => download(new URL(p, root), signal, true)));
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
