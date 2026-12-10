/** Хранилище «Зашифровано в браузере»: AES-GCM + PBKDF2, неверный пароль, в записи нет открытого ключа. */
import { decryptSecret, encryptSecret, keyVault, memoryVaultBackend, setVaultBackend, indexedDbBackend } from './keyVault';
import { FAKE_KEY } from '../testing';

describe('keyVault (browser_encrypted)', () => {
  afterAll(() => setVaultBackend(indexedDbBackend));

  it('шифрует и расшифровывает; в записи нет ни ключа, ни пароля', async () => {
    const rec = await encryptSecret(FAKE_KEY, 'correct horse', 1000);
    expect(rec.alg).toBe('AES-GCM-256/PBKDF2-SHA256');
    const json = JSON.stringify(rec);
    expect(json).not.toContain(FAKE_KEY);
    expect(json).not.toContain('correct horse');
    expect(await decryptSecret(rec, 'correct horse')).toBe(FAKE_KEY);
  });

  it('неверный пароль → wrong_password; короткий пароль отклоняется', async () => {
    const rec = await encryptSecret(FAKE_KEY, 'correct horse', 1000);
    await expect(decryptSecret(rec, 'wrong password')).rejects.toThrow('wrong_password');
    await expect(encryptSecret(FAKE_KEY, 'short')).rejects.toThrow('password_too_short');
  });

  it('save/unlock/remove через хранилище; соль и IV случайные', async () => {
    const mem = memoryVaultBackend();
    setVaultBackend(mem);
    await keyVault.save('aip_x', FAKE_KEY, 'long password 1');
    expect(await keyVault.has('aip_x')).toBe(true);
    expect(JSON.stringify(mem.dump())).not.toContain(FAKE_KEY);
    expect(await keyVault.unlock('aip_x', 'long password 1')).toBe(FAKE_KEY);
    const a = await encryptSecret(FAKE_KEY, 'long password 1', 1000);
    const b = await encryptSecret(FAKE_KEY, 'long password 1', 1000);
    expect(a.salt).not.toBe(b.salt);
    expect(a.data).not.toBe(b.data);
    await keyVault.remove('aip_x');
    expect(await keyVault.has('aip_x')).toBe(false);
  }, 20_000);
});
