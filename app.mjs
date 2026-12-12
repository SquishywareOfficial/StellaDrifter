import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ignoreMissing, importImage } from './importer.mjs';
import { defaultVips } from './libvips.mjs';

const appRoot = fileURLToPath(new URL('.', import.meta.url));
const usage = [
  'node app.mjs serve [--open] [--fullscreen] [--port 8765] [--library folder]',
  'node app.mjs import <TIFF> --id <image-id> [--title "Display name"] [--vips path] [--library folder]',
].join('\n');

try {
  const [command, ...args] = process.argv.slice(2);
  if (command !== 'import' && command !== 'serve') {
    console.log(usage);
    process.exitCode = command && command !== '--help' ? 1 : 0;
  } else {
    const configFile = await readFile(join(appRoot, 'viewer.config.json'), 'utf8').catch(ignoreMissing);
    const config = configFile ? JSON.parse(configFile) : {};
    const commonOptions = { library: { type: 'string' } };
    const options = command === 'import'
      ? { ...commonOptions, id: { type: 'string' }, title: { type: 'string' }, vips: { type: 'string' } }
      : { ...commonOptions, port: { type: 'string' }, open: { type: 'boolean' }, fullscreen: { type: 'boolean' } };
    const { values, positionals } = parseArgs({ args, options, allowPositionals: command === 'import' });
    const library = values.library ? resolve(values.library) : resolve(appRoot, config.library ?? 'library');
    if (command === 'import') {
      if (positionals.length !== 1) throw new Error(usage);
      const vips = values.vips
        ? absoluteExecutable(values.vips, process.cwd())
        : absoluteExecutable(config.vips ?? defaultVips(appRoot), appRoot);
      const imported = await importImage({ ...values, source: positionals[0], library, vips });
      console.log('Imported ' + imported.title + ' (' + imported.width + ' × ' + imported.height + ')\n' + imported.directory);
    } else {
      const port = Number(values.port ?? 8765);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Choose a valid TCP port.');
      const { startServer } = await import('./server.mjs');
      await startServer({ appRoot, library, port, open: values.open || values.fullscreen, fullscreen: values.fullscreen });
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

function absoluteExecutable(value, from) {
  return isAbsolute(value) || value.includes('/') || value.includes('\\') ? resolve(from, value) : value;
}
