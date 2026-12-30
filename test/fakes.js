import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { base64UrlEncode } from '../src/auth.js';

const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);
const MIGRATION_SQLS = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => readFileSync(new URL(name, MIGRATIONS_DIR), 'utf8'));

/**
 * Real SQLite-backed D1 stand-in using Node's built-in node:sqlite.
 * Enforces real partial unique indexes, foreign keys, and SQL semantics.
 */
export function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const sql of MIGRATION_SQLS) {
    sqlite.exec(sql);
  }

  function wrapStatement(sql, bound = []) {
    return {
      bind(...params) {
        return wrapStatement(sql, params.map((p) => (p === undefined ? null : p)));
      },
      async first() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...bound);
        return row ? { ...row } : null;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...bound).map((r) => ({ ...r }));
        return { results: rows };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...bound);
        return { meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }

  return {
    sqlite,
    prepare(sql) {
      return wrapStatement(sql);
    },
  };
}

export function createFakeKV() {
  const store = new Map();
  return {
    store,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

function bufferToPem(buffer, label) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = btoa(bin).match(/.{1,64}/g).join('\n');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

export async function createTestRsaKeypair(kid = 'test-kid-1') {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  return {
    kid,
    privateKey: keyPair.privateKey,
    privateKeyPem: bufferToPem(pkcs8, 'PRIVATE KEY'),
    publicJwk: { ...publicJwk, kid, alg: 'RS256', use: 'sig' },
  };
}

export async function signTestOidcJwt(claims, rsaKey) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: rsaKey.kid }));
  const payload = base64UrlEncode(JSON.stringify(claims));
  const input = `${header}.${payload}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    rsaKey.privateKey,
    new TextEncoder().encode(input),
  );
  return `${input}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export function createTestCtx() {
  const promises = [];
  return {
    waitUntil(p) {
      promises.push(Promise.resolve(p));
    },
    async drain() {
      while (promises.length > 0) {
        const next = promises.splice(0, promises.length);
        await Promise.all(next);
      }
    },
  };
}
