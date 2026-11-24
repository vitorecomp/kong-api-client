import { describe, expect, it } from 'vitest';
import { KongHttpError } from '../../../src/index.js';
import { deleteIgnoringNotFound } from '../../support/crud.js';
import { TLS_FIXTURES } from '../../support/fixtures/tls/index.js';
import { liveKong, unique } from '../../support/live.js';

describe('live special: acme endpoints', () => {
  const kong = liveKong();

  it('exercises /acme, /acme/certificates, and /acme/certificates/{host} with the acme plugin enabled', async () => {
    const host = `${unique('acme')}.example.test`;

    let pluginId: string | undefined;
    let certId: string | undefined;
    let storageId: string | undefined;

    try {
      const storedCert = await kong.certificates.create({
        cert: TLS_FIXTURES.rsaCert,
        key: TLS_FIXTURES.rsaKey,
        snis: [host],
      });
      certId = storedCert.id;

      const storageEntry = await kong.acmeStorage.create({
        key: `kong_acme:renew_config:${host}`,
        value: JSON.stringify({ host }),
      });
      storageId = storageEntry.id;

      const plugin = await kong.plugins.create({
        name: 'acme',
        config: {
          account_email: 'test@example.com',
          tos_accepted: true,
          storage: 'kong',
          domains: [host],
        },
      });
      pluginId = plugin.id;

      // GET /acme/certificates -> 200 (lists the seeded renew-tracked certificate)
      const list = await kong.acme.certificates();
      expect(Array.isArray(list.data)).toBe(true);
      if (Array.isArray(list.data)) {
        const matched = list.data.find((item) => item.host === host);
        expect(matched).toBeDefined();
        expect(matched?.valid).toBe(true);
        expect(matched?.issuer_cn).toBe('rsa-leaf.example.invalid');
      }

      // GET /acme/certificates/{host} -> 200 (parses the certificate served for the SNI)
      const single = await kong.acme.certificate(host);
      expect(single.data.host).toBe(host);
      expect(single.data.issuer_cn).toBe('rsa-leaf.example.invalid');
      expect(single.data.valid).toBe(true);
      expect(typeof single.data.digest).toBe('string');
      expect(single.data.digest.length).toBeGreaterThan(0);
      expect(typeof single.data.serial_number).toBe('string');
      expect(single.data.pubkey_type).toBe('RSA');

      // PATCH /acme -> 202
      const renewed = await kong.acme.renew();
      expect(renewed.message).toMatch(/renewal/i);

      // POST /acme with HTTP-01 challenge flow check -> 400 (no port-80 listener / public DNS)
      await expect(
        kong.acme.createCertificate(host, { testHttpChallengeFlow: true }),
      ).rejects.toSatisfy((error: unknown) => {
        expect(error).toBeInstanceOf(KongHttpError);
        if (!(error instanceof KongHttpError)) {
          return false;
        }
        expect(error.status).toBe(400);
        expect(error.message).toMatch(/problem found running sanity check/);
        return true;
      });
    } finally {
      if (pluginId) {
        await deleteIgnoringNotFound(() => kong.plugins.delete(pluginId!));
      }
      if (storageId) {
        await deleteIgnoringNotFound(() => kong.acmeStorage.delete(storageId!));
      }
      if (certId) {
        await deleteIgnoringNotFound(() => kong.certificates.delete(certId!));
      }
    }
  });
});
