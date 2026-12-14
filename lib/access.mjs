import { createRemoteJWKSet, jwtVerify } from 'jose';
import { normalizeEmail } from './validation.mjs';

export function accessIdentity({ teamDomain, audience }, keys) {
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain ?? '') || !/^[a-f0-9]{64}$/.test(audience ?? '')) {
    throw new Error('Set CLOUDFLARE_TEAM_DOMAIN and CLOUDFLARE_ACCESS_AUD before starting.');
  }
  const issuer = 'https://' + teamDomain;
  const jwks = keys ?? createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer), { timeoutDuration: 5000 });
  return async function identity(token) {
    if (typeof token !== 'string' || token.length > 12000) return null;
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'sub'], clockTolerance: 5,
      });
      if (payload.type !== 'app' || typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 255) return null;
      const email = normalizeEmail(payload.email);
      return email ? { email, subject: payload.sub } : null;
    } catch {
      return null;
    }
  };
}
