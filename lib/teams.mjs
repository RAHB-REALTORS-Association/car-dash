import { normalizeEmail } from './validation.mjs';

// Cornerstone department groups verified by Object ID in the Entra admin center.
const cornerstoneProvider = '98748098-8780-43e3-8df0-7d210bc76fee';
const cornerstoneTeams = [
  ['communications', 'Communications', '42df9934-b8c5-4d8c-b8b3-81e7b312f565'],
  ['events', 'Events', 'e1d548ba-739a-45c2-a6cd-594f43d07696'],
  ['finance', 'Finance', '7499e08e-d138-4f08-9983-bc562eca6281'],
  ['government-relations', 'Government Relations', '81c11368-f656-4a1f-902a-26f94de01079'],
  ['it', 'Information Technology', '04d805ad-3d80-4292-87f8-b17e6b94d95a'],
  ['member-experience', 'Membership Engagement', 'd78fc73f-8dc8-46f3-97e7-7faf083c9a3c'],
  ['membership', 'Membership', '3cc0078e-e201-4b1c-91e1-81cf93c8b8e7'],
  ['mls', 'MLS®', '4c95a2e0-52f3-4a2a-a15d-e81d02147bae'],
  ['professional-development', 'Professional Development', '72c37105-e309-4d00-b1c9-7867e3a502a2'],
  ['professional-standards', 'Professional Standards', '2acd33e0-3c79-4c27-87f4-9ffc64944aa0'],
];
const departmentIds = new Map(cornerstoneTeams.map(([id, name]) => [name.toLowerCase(), id]));
departmentIds.set('executive office', 'executive-office');

// The staff directory renders the Entra department value without a group-name lookup.
export function entraTeams({ tenantId, clientId, clientSecret, fetchGraph = fetch }) {
  const guid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  if (!guid.test(tenantId ?? '') || !guid.test(clientId ?? '') || !clientSecret) return async () => null;

  const tokenEndpoint = new URL('/' + tenantId + '/oauth2/v2.0/token', 'https://login.microsoftonline.com');
  let token;
  let expiresAt = 0;
  let pendingToken;

  async function requestToken() {
    const response = await fetchGraph(tokenEndpoint, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: clientId, client_secret: clientSecret,
        grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default',
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return null;
    const { access_token, expires_in } = await response.json();
    if (typeof access_token !== 'string' || !access_token) return null;
    token = access_token;
    expiresAt = Date.now() + Math.max(0, Number(expires_in) - 60) * 1000;
    return token;
  }

  function currentToken() {
    if (token && Date.now() < expiresAt) return token;
    pendingToken ??= requestToken().finally(() => { pendingToken = undefined; });
    return pendingToken;
  }

  return async function resolveDepartment(_accessToken, person) {
    const email = normalizeEmail(person?.email);
    if (!email) return null;
    try {
      const graphToken = await currentToken();
      if (!graphToken) return null;
      const address = "'" + email.replaceAll("'", "''") + "'";
      const url = new URL('https://graph.microsoft.com/v1.0/users');
      url.search = new URLSearchParams({
        '$filter': 'mail eq ' + address + ' or userPrincipalName eq ' + address,
        '$select': 'mail,userPrincipalName,accountEnabled,department',
        '$top': '2',
      });
      const response = await fetchGraph(url, {
        headers: { Authorization: 'Bearer ' + graphToken, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(3500),
      });
      if (!response.ok) return null;
      const page = await response.json();
      if (!Array.isArray(page?.value) || page.value.length !== 1 || page['@odata.nextLink']) return null;
      const profile = page.value[0];
      if (profile?.accountEnabled !== true || normalizeEmail(profile.mail || profile.userPrincipalName) !== email) return null;
      if (profile.department === null || profile.department === '') return [];
      if (typeof profile.department !== 'string') return null;
      const name = profile.department.trim();
      if (!name) return [];
      const key = name.normalize('NFC').toLowerCase();
      return [{ id: departmentIds.get(key) ?? 'department:' + key, name }];
    } catch {
      return null;
    }
  };
}

export function accessTeams(teamDomain, {
  provider = cornerstoneProvider,
  teams = cornerstoneTeams,
  fetchIdentity = fetch,
} = {}) {
  const endpoint = new URL('https://' + teamDomain + '/cdn-cgi/access/get-identity');
  return async function resolveTeams(token, { subject, email }) {
    try {
      // The caller has already verified this exact token for CAR Dash.
      const response = await fetchIdentity(endpoint, {
        headers: { Cookie: 'CF_Authorization=' + token, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return null;
      const identity = await response.json();
      if (identity?.user_uuid !== subject || normalizeEmail(identity?.email) !== email ||
          identity?.idp?.type !== 'azureAD' || identity.idp.id !== provider ||
          !Array.isArray(identity.groups)) return null;

      const groups = new Set(identity.groups.map((group) => typeof group?.id === 'string' ? group.id.toLowerCase() : null));
      return teams.filter(([, , groupId]) => groups.has(groupId)).map(([id, name]) => ({ id, name }));
    } catch {
      return null;
    }
  };
}
