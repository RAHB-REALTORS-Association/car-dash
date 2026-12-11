import { parse } from 'parse5';
import { logoData, logoLimit, logoTypes } from './validation.mjs';
import { Resolver } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(address, prefix, 'ipv4');

const redirectCodes = new Set([301, 302, 303, 307, 308]);
const imageTypes = new Set(logoTypes);
const documentTypes = new Set(['text/html', 'application/xhtml+xml']);

function publicUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      isIP(url.hostname) || url.hostname.startsWith('[') || !url.hostname.includes('.')) {
    throw new Error('Expected a public HTTPS hostname');
  }
  return url;
}

async function fetchPublic(value, { limit, types, signal, redirects = 3 }) {
  const url = publicUrl(value);
  const resolver = new Resolver({ timeout: 1500, tries: 2 });
  signal.throwIfAborted();
  const cancel = () => resolver.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  const addresses = await resolver.resolve4(url.hostname).finally(() => signal.removeEventListener('abort', cancel));
  if (!addresses.length || addresses.some((address) => blocked.check(address, 'ipv4'))) {
    throw new Error('Host does not resolve exclusively to public IPv4 addresses');
  }

  const result = await new Promise((resolve, reject) => {
    const outgoing = request(url, {
      family: 4,
      agent: false,
      signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
      headers: { Accept: [...types].join(', '), 'User-Agent': 'Cornerstone-App-Directory-Preview/1.0' },
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, [{ address: addresses[0], family: 4 }]);
        else callback(null, addresses[0], 4);
      },
    }, (response) => {
      const { statusCode, headers } = response;
      const type = (headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (redirectCodes.has(statusCode) && typeof headers.location === 'string') {
        resolve({ redirect: headers.location });
        response.destroy();
        return;
      }
      if (statusCode !== 200 || !types.has(type)) {
        reject(new Error('Remote response unavailable or unsupported'));
        response.destroy();
        return;
      }
      let size = 0;
      const chunks = [];
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size <= limit) chunks.push(chunk);
        else {
          reject(new Error('Remote response exceeded the size limit'));
          response.destroy();
        }
      });
      response.on('error', reject);
      response.on('end', () => resolve({ body: Buffer.concat(chunks), type, url }));
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
  if (!result.redirect) return result;
  const next = new URL(result.redirect, url);
  if (types === documentTypes && isSignInHost(next.hostname)) return { url: next };
  if (!redirects) throw new Error('Too many redirects');
  return fetchPublic(next, { limit, types, signal, redirects: redirects - 1 });
}

function clean(value) { return (value ?? '').replace(/\s+/gu, ' ').trim(); }

export function extractMetadata(html) {
  const root = parse(html).childNodes.find((node) => node.tagName === 'html');
  const head = root?.childNodes.find((node) => node.tagName === 'head');
  const meta = new Map();
  const icons = { touch: [], standard: [] };
  let fallbackTitle = '';
  for (const node of head?.childNodes ?? []) {
    const fields = new Map(node.attrs?.map(({ name, value }) => [name, value]));
    if (node.tagName === 'meta') {
      const key = (fields.get('property') || fields.get('name'))?.toLowerCase();
      const value = clean(fields.get('content'));
      if (key && value && !meta.has(key)) meta.set(key, value);
    } else if (node.tagName === 'title') {
      fallbackTitle ||= clean(node.childNodes[0]?.value);
    } else if (node.tagName === 'link') {
      const rel = fields.get('rel')?.toLowerCase().split(/\s+/) ?? [];
      const href = fields.get('href');
      if (href && rel.includes('apple-touch-icon')) icons.touch.push(href);
      if (href && rel.includes('icon')) icons.standard.push(href);
    }
  }
  const title = meta.get('og:title') || meta.get('twitter:title') || meta.get('application-name') || fallbackTitle;
  return {
    title: title.slice(0, 80),
    description: (meta.get('og:description') || meta.get('description') || meta.get('twitter:description') || '').slice(0, 180),
    icons: [...icons.touch, ...icons.standard],
  };
}

function isSignInHost(hostname) {
  return hostname.endsWith('.cloudflareaccess.com') || hostname === 'login.microsoftonline.com' || hostname === 'accounts.google.com';
}

export async function discover(value) {
  const signal = AbortSignal.timeout(12000);
  const fallback = { title: '', description: '', logo: '', message: 'Could not read app details. The launch URL is ready for you to fill in the card.' };
  try {
    const page = await fetchPublic(value, { limit: 512 * 1024, types: documentTypes, signal });
    if (isSignInHost(page.url.hostname) || page.url.pathname.startsWith('/cdn-cgi/access/')) {
      return { ...fallback, message: 'The app requires sign-in. Enter the details to keep this launch URL.' };
    }
    const { title, description, icons } = extractMetadata(page.body.toString('utf8'));
    let logo = '';
    const candidates = [...new Set([...icons.slice(0, 2), '/favicon.ico'])];
    for (const candidate of candidates) {
      try {
        const image = await fetchPublic(new URL(candidate, page.url), { limit: logoLimit, types: imageTypes, signal, redirects: 1 });
        logo = logoData(image.type, image.body);
        break;
      } catch {
        // Try the next declared icon, then the conventional favicon.
      }
    }
    const count = [title, description, logo].filter(Boolean).length;
    const message = count
      ? 'Found ' + count + ' of 3 details. Review the card before publishing.'
      : fallback.message;
    return { title, description, logo, message };
  } catch {
    return fallback;
  }
}
