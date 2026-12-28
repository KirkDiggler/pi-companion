import 'reflect-metadata';
import {
  X509CertificateGenerator,
  BasicConstraintsExtension,
  SubjectAlternativeNameExtension,
  ExtendedKeyUsage,
  ExtendedKeyUsageExtension,
  KeyUsagesExtension,
  KeyUsageFlags,
} from '@peculiar/x509';
import { webcrypto, randomBytes, KeyObject, X509Certificate } from 'node:crypto';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { openSync, closeSync, constants } from 'node:fs';

export const desktopOpener = (platform = process.platform) =>
  platform === 'darwin' ? '/usr/bin/open' : 'xdg-open';

// Darwin's BSD flock is tied to this open file description, not a PID or a timer.
// Keep the winning fd open until process exit, including stale socket cleanup.
// Linux retains util-linux flock so install.sh and the travel service share its lock.
export function lockHub(path) {
  const { tryLock } = createRequire(import.meta.url)('fs-native-extensions');
  const fd = openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  let acquired = false;
  try {
    acquired = tryLock(fd);
    return acquired;
  } finally {
    if (!acquired) closeSync(fd);
  }
}

// No CLI-specific OpenSSL flags, temporary key files or external signing services.
export async function certificate(host) {
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const now = Date.now();
  const issued = await X509CertificateGenerator.createSelfSigned(
    {
      serialNumber: randomBytes(16).toString('hex'),
      name: 'CN=Pi Companion',
      keys,
      signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
      notBefore: new Date(now - 60000),
      notAfter: new Date(now + 30 * 86400000),
      extensions: [
        new BasicConstraintsExtension(false, undefined, true),
        new SubjectAlternativeNameExtension([{ type: isIP(host) ? 'ip' : 'dns', value: host }]),
        new KeyUsagesExtension(KeyUsageFlags.digitalSignature, true),
        new ExtendedKeyUsageExtension([ExtendedKeyUsage.serverAuth]),
      ],
    },
    webcrypto,
  );
  const cert = issued.toString('pem');
  return {
    cert,
    key: KeyObject.from(keys.privateKey).export({ type: 'pkcs8', format: 'pem' }),
    fingerprint: new X509Certificate(cert).fingerprint256,
  };
}
