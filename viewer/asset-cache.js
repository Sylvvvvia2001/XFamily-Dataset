// Keep compressed, immutable source files in the browser. A single transaction
// updates bytes and recency together, so eviction remains correct across tabs.
export function createAssetCache(name, maxBytes = 1280 * 1024 * 1024) {
  let opening;
  let limit = maxBytes;
  let writeBlocked = false;
  const touched = new Set();

  function open() {
    if (!opening) {
      opening = new Promise(resolve => {
        let settled = false;
        const finish = db => {
          if (settled) { db?.close(); return; }
          settled = true;
          clearTimeout(timer);
          resolve(db);
        };
        const timer = setTimeout(() => finish(null), 1800);
        try {
          const request = indexedDB.open(name, 1);
          request.onupgradeneeded = () => {
            const db = request.result;
            db.createObjectStore('files');
            db.createObjectStore('usage', {keyPath:'key'}).createIndex('byUse', 'lastUse');
            db.createObjectStore('totals');
          };
          request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => { db.close(); opening = undefined; };
            finish(db);
          };
          request.onerror = request.onblocked = () => finish(null);
        } catch { finish(null); }
      });
      try {
        navigator.storage?.estimate?.().then(({quota}) => {
          if (quota > 0) limit = Math.min(maxBytes, Math.floor(quota / 4));
        }).catch(() => {});
      } catch { /* Storage estimates are optional in restricted browser modes. */ }
    }
    return opening;
  }

  function touch(db, key) {
    if (touched.has(key)) return;
    touched.add(key);
    const usage = db.transaction('usage', 'readwrite').objectStore('usage');
    const request = usage.get(key);
    request.onsuccess = () => {
      const row = request.result;
      if (row && Date.now() - row.lastUse > 60000) {
        row.lastUse = Date.now();
        try { usage.put(row); } catch { /* Recency is optional on a read. */ }
      }
    };
  }

  async function read(key) {
    try {
      const db = await open();
      if (!db) return null;
      const blob = await new Promise((resolve, reject) => {
        const request = db.transaction('files').objectStore('files').get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (!(blob instanceof Blob)) return null;
      try { touch(db, key); } catch { /* Reads may still work in a read-only store. */ }
      return blob;
    } catch { return null; }
  }

  async function write(key, blob) {
    if (writeBlocked || blob.size > limit) return false;
    const db = await open();
    if (!db) return false;
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(['files','usage','totals'], 'readwrite');
        tx.oncomplete = () => resolve(true);
        let failure;
        tx.onabort = () => reject(failure || tx.error);
        const files = tx.objectStore('files'), usage = tx.objectStore('usage'), totals = tx.objectStore('totals');
        const existing = usage.getKey(key);
        existing.onsuccess = () => {
          if (existing.result !== undefined) return;
          const total = totals.get('bytes');
          total.onsuccess = () => {
            let bytes = total.result || 0;
            const insert = () => {
              try {
                files.put(blob, key);
                usage.put({key, bytes:blob.size, lastUse:Date.now()});
                totals.put(bytes + blob.size, 'bytes');
              } catch (err) {
                failure = err;
                tx.abort();
              }
            };
            if (bytes + blob.size <= limit) { insert(); return; }
            const oldest = usage.index('byUse').openCursor();
            oldest.onsuccess = () => {
              const cursor = oldest.result;
              if (!cursor || bytes + blob.size <= limit) { insert(); return; }
              files.delete(cursor.primaryKey);
              touched.delete(cursor.primaryKey);
              bytes -= cursor.value.bytes;
              cursor.delete();
              cursor.continue();
            };
          };
        };
      });
    } catch (err) {
      if (['QuotaExceededError','DataCloneError','SecurityError','InvalidStateError'].includes(err?.name)) writeBlocked = true;
      return false;
    }
  }
  async function has(key) {
    const db = await open();
    if (!db) return false;
    try {
      return await new Promise((resolve, reject) => {
        const req = db.transaction('usage').objectStore('usage').getKey(key);
        req.onsuccess = () => resolve(req.result !== undefined);
        req.onerror = () => reject(req.error);
      });
    } catch { return false; }
  }
  return {read, write, has, async writable() { return !writeBlocked && !!await open(); }};
}
