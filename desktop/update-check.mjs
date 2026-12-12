const repository = 'SquishywareOfficial/StellaDrifter';
export const repositoryUrl = 'https://github.com/' + repository;
export const latestReleaseUrl = repositoryUrl + '/releases/latest';
const latestReleaseApi = 'https://api.github.com/repos/' + repository + '/releases/latest';
const timedOut = 'The update check timed out. Try again.';

export async function checkForUpdate(installedVersion, request = fetch) {
  const installed = versionParts(installedVersion);
  if (!installed) throw new Error('This build has an invalid version number.');

  const signal = AbortSignal.timeout(6000);
  let response;
  try {
    response = await request(latestReleaseApi, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Stella-Drifter/' + installedVersion,
        'X-GitHub-Api-Version': '2026-03-10',
      },
      signal,
      redirect: 'error',
    });
  } catch {
    throw new Error(signal.aborted ? timedOut : 'Could not reach GitHub. Check your connection and try again.');
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 403 || response.status === 429) {
      throw new Error('GitHub is limiting update checks. Try again later.');
    }
    if (response.status === 404) throw new Error('There is no published release on GitHub.');
    throw new Error('GitHub could not check for updates. Try again later.');
  }

  const release = await response.json().catch(() => null);
  if (signal.aborted) throw new Error(timedOut);
  const latest = versionParts(release?.tag_name);
  if (!latest) throw new Error('GitHub returned an invalid release version.');

  const difference = latest.findIndex((part, index) => part !== installed[index]);
  return difference >= 0 && latest[difference] > installed[difference] ? latest.join('.') : null;
}

function versionParts(version) {
  if (typeof version !== 'string') return null;
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}
