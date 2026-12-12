import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const vipsVersion = '8.19.0';

export function cachedVipsDirectory(projectDir) {
  return join(projectDir, '.cache', 'libvips', vipsVersion);
}

export function defaultVips(projectDir) {
  if (process.platform !== 'win32') return 'vips';
  const cached = join(cachedVipsDirectory(projectDir), 'bin', 'vips.exe');
  return existsSync(cached) ? cached : 'vips.exe';
}
