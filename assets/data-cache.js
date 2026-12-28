(function (root) {
  'use strict';

  const DB_NAME = 'pharmasug-data';
  const STORE = 'bodies';
  let dbPromise = null;

  function openDb() {
    if (!root.indexedDB) return Promise.reject(new Error('IndexedDB 不可用'));
    if (!dbPromise) {
      dbPromise = new Promise(function (resolve, reject) {
        const req = root.indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = function () {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error('IndexedDB 打开失败')); };
      }).catch(function (err) {
        dbPromise = null;
        throw err;
      });
    }
    return dbPromise;
  }

  function idbGet(db, key) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = function () { resolve(req.result || null); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB 读取失败')); };
    });
  }

  function idbPut(db, key, value) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error || new Error('IndexedDB 写入失败')); };
    });
  }

  function idbDelete(db, key) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error || new Error('IndexedDB 删除失败')); };
    });
  }

  function decodeUtf8(u8) {
    return new TextDecoder('utf-8').decode(u8);
  }

  function parseBytes(buffer) {
    const u8 = new Uint8Array(buffer);
    if (u8.length > 1 && u8[0] === 0x1f && u8[1] === 0x8b) {
      if (!root.fflate) throw new Error('解压库未加载');
      return {
        parsed: JSON.parse(decodeUtf8(root.fflate.gunzipSync(u8))),
        stored: buffer.slice(0)
      };
    }
    const parsed = JSON.parse(decodeUtf8(u8));
    let stored = buffer.slice(0);
    if (root.fflate) {
      const gz = root.fflate.gzipSync(u8);
      stored = gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength);
    }
    return { parsed: parsed, stored: stored };
  }

  /**
   * Fetch a yearly body shard, persisting the compressed bytes in IndexedDB.
   * The version is part of the cache key so unchanged years are not refetched.
   */
  async function getBodyYear(year, version, baseUrl) {
    const key = String(year);
    const ver = String(version || '');
    let db = null;
    try { db = await openDb(); } catch (err) { db = null; }

    if (db) {
      try {
        const rec = await idbGet(db, key);
        if (rec && rec.version === ver && rec.data) {
          try {
            return parseBytes(rec.data).parsed;
          } catch (err) {
            try { await idbDelete(db, key); } catch (err2) { /* ignore */ }
          }
        }
      } catch (err) { /* fall through to network */ }
    }

    const base = String(baseUrl || new URL('data/bodies/', root.location.href).href);
    const url = base + encodeURIComponent(key) + '.json.gz' + (ver ? '?v=' + encodeURIComponent(ver) : '');
    const res = await fetch(url, { cache: 'default' });
    if (!res.ok) throw new Error('加载正文失败：HTTP ' + res.status);
    const parsed = parseBytes(await res.arrayBuffer());
    if (db && ver) {
      try { await idbPut(db, key, { version: ver, data: parsed.stored }); } catch (err) { /* quota */ }
    }
    return parsed.parsed;
  }

  root.PharmaDataCache = { getBodyYear: getBodyYear };
})(typeof self !== 'undefined' ? self : this);
