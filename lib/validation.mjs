import { categories } from '../public/categories.mjs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z]{2,}$/i.test(email)
    ? email : null;
}

export function validateUrl(value) {
  if (typeof value === 'string' && value.length <= 2048) {
    const url = URL.parse(value.trim());
    if (url?.protocol === 'https:' && !url.username && !url.password && !url.port &&
        url.hostname.includes('.') && url.href.length <= 2048) return url.href;
  }
  throw new HttpError(400, 'Enter an HTTPS URL with no credentials or custom port.');
}

export const logoLimit = 128 * 1024;
export const logoTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/x-icon', 'image/vnd.microsoft.icon'];
const signatures = {
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  'image/jpeg': (b) => b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
  'image/webp': (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
  'image/gif': (b) => ['GIF87a', 'GIF89a'].includes(b.toString('ascii', 0, 6)),
  'image/x-icon': (b) => b.subarray(0, 4).equals(Buffer.from('00000100', 'hex')),
};

export function logoData(type, bytes) {
  if (type === 'image/vnd.microsoft.icon') type = 'image/x-icon';
  if (bytes.length > logoLimit || !Object.hasOwn(signatures, type) || !signatures[type](bytes)) {
    throw new HttpError(400, 'Choose a valid PNG, JPEG, WebP, GIF, or ICO image up to 128 KB.');
  }
  return 'data:' + type + ';base64,' + bytes.toString('base64');
}

function validateTags(input) {
  if (!Array.isArray(input) || input.length > 12) throw new HttpError(400, 'Enter up to 12 tags.');
  const tags = new Map();
  for (const value of input) {
    if (typeof value !== 'string' || /[,\u0000-\u001f\u007f]/u.test(value)) {
      throw new HttpError(400, 'Enter tags as plain text, separated by commas.');
    }
    const label = value.normalize('NFC').trim().replace(/\s+/gu, ' ');
    if (label.length > 40) throw new HttpError(400, 'Keep each tag to 40 characters or fewer.');
    const key = label.toLowerCase();
    if (label && !tags.has(key)) tags.set(key, label);
  }
  return [...tags.values()];
}

export function validateCard(input, publish) {
  const { title, description, category, logo = '', url, visibility = 'staff', tags = [] } = input;
  if (typeof title !== 'string' || title.trim().length > 80 || (publish && !title.trim())) {
    throw new HttpError(400, 'Enter an app name up to 80 characters.');
  }
  if (typeof description !== 'string' || description.trim().length > 180) {
    throw new HttpError(400, 'Enter a description up to 180 characters.');
  }
  if (typeof category !== 'string' || !Object.hasOwn(categories, category)) {
    throw new HttpError(400, 'Choose an app category.');
  }
  if (visibility !== 'staff' && visibility !== 'admins') {
    throw new HttpError(400, 'Choose who can see this app.');
  }
  let image = '';
  if (logo !== '') {
    const match = typeof logo === 'string' && logo.length <= 175000 &&
      /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(logo);
    if (!match) throw new HttpError(400, 'Choose a supported logo image.');
    image = logoData(match[1], Buffer.from(match[2], 'base64'));
  }
  return {
    url: validateUrl(url), title: title.trim(), description: description.trim(),
    category, visibility, tags: validateTags(tags), logo: image,
  };
}
