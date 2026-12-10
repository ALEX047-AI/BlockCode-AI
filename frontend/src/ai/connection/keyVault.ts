/**
 * Хранилище ключа «Зашифровано в браузере» (AI_CONNECTION_SPEC §5):
 * IndexedDB + WebCrypto AES-GCM 256, ключ шифрования выводится из пароля пользователя PBKDF2-SHA-256
 * (310 000 итераций, соль 16 байт, IV 12 байт). В IndexedDB лежит только шифртекст, соль и IV;
 * пароль и открытый ключ API нигде не сохраняются. Расшифрованный ключ сразу уходит в backend
 * (PUT /ai/profiles/{id}/key) и держится там только в памяти сессии.
 */

export interface EncryptedRecord {
  v: 1;
  alg: 'AES-GCM-256/PBKDF2-SHA256';
  iterations: number;
  salt: string; // base64
  iv: string; // base64
  data: string; // base64 шифртекст
  createdAt: string;
}

export const PBKDF2_ITERATIONS = 310_000;
export const MIN_PASSWORD_LENGTH = 8;

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new Error('webcrypto_unavailable');
  return c.subtle;
}

export function webCryptoAvailable(): boolean {
  return !!globalThis.crypto?.subtle && typeof globalThis.indexedDB !== 'undefined';
}

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptSecret(secret: string, password: string, iterations = PBKDF2_ITERATIONS): Promise<EncryptedRecord> {
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error('password_too_short');
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);
  const key = await deriveKey(password, salt, iterations);
  const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(secret)));
  return { v: 1, alg: 'AES-GCM-256/PBKDF2-SHA256', iterations, salt: b64(salt), iv: b64(iv), data: b64(data), createdAt: new Date().toISOString() };
}

/** Неверный пароль → Error('wrong_password') (AES-GCM не проходит проверку тега). */
export async function decryptSecret(rec: EncryptedRecord, password: string): Promise<string> {
  const key = await deriveKey(password, unb64(rec.salt), rec.iterations);
  try {
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, key, unb64(rec.data));
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('wrong_password');
  }
}

/* ------------------------------------------------------------ хранилище */

export interface VaultBackend {
  get(id: string): Promise<EncryptedRecord | null>;
  put(id: string, rec: EncryptedRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

const DB_NAME = 'blockcode-ai-vault';
const STORE = 'keys';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('idb_open_failed'));
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error ?? new Error('idb_failed'));
        t.oncomplete = () => db.close();
      }),
  );
}

export const indexedDbBackend: VaultBackend = {
  get: async (id) => ((await tx<EncryptedRecord | undefined>('readonly', (s) => s.get(id))) ?? null),
  put: async (id, rec) => {
    await tx('readwrite', (s) => s.put(rec, id));
  },
  delete: async (id) => {
    await tx('readwrite', (s) => s.delete(id));
  },
};

let backend: VaultBackend = indexedDbBackend;

/** Для тестов: подменить хранилище (jsdom не реализует IndexedDB). */
export function setVaultBackend(b: VaultBackend): void {
  backend = b;
}

export function memoryVaultBackend(): VaultBackend & { dump: () => Record<string, EncryptedRecord> } {
  const m = new Map<string, EncryptedRecord>();
  return {
    get: async (id) => m.get(id) ?? null,
    put: async (id, rec) => {
      m.set(id, rec);
    },
    delete: async (id) => {
      m.delete(id);
    },
    dump: () => Object.fromEntries(m),
  };
}

export const keyVault = {
  async save(profileId: string, secret: string, password: string): Promise<void> {
    await backend.put(profileId, await encryptSecret(secret, password));
  },
  async unlock(profileId: string, password: string): Promise<string> {
    const rec = await backend.get(profileId);
    if (!rec) throw new Error('not_found');
    return decryptSecret(rec, password);
  },
  async has(profileId: string): Promise<boolean> {
    try {
      return !!(await backend.get(profileId));
    } catch {
      return false;
    }
  },
  async remove(profileId: string): Promise<void> {
    try {
      await backend.delete(profileId);
    } catch {
      /* нет IndexedDB — удалять нечего */
    }
  },
};
