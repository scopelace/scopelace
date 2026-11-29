import { Logger } from '@nestjs/common';
import { createApp } from './app.factory';
import { makeDataPrivate, privateUmask } from './common/private-data';
import { loadConfig } from './config';

async function bootstrap(): Promise<void> {
  privateUmask();
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig();
  } catch (err) {
    // A setting that is not allowed (an address other than this computer, a bad port): one clear line, no stack trace.
    console.error(`\nScopeLace did not start: ${(err as Error).message}\n`);
    process.exit(1);
  }
  const log = new Logger('ScopeLace');
  if (makeDataPrivate(config.dataDir).length) log.log('Made the data folder private: only your account can read it now');
  const app = await createApp(config);
  try {
    await app.listen(config.port, config.host);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      console.error(`\nPort ${config.port} is already in use: ScopeLace (or another program) is already running on it.\nOpen http://127.0.0.1:${config.port} if it is ScopeLace, stop the other one, or set SCOPELACE_PORT to another port.\n`);
      process.exit(1);
    }
    throw err;
  }
  log.log(`API on http://${config.host}:${config.port}/api (data: ${config.dataDir})`);
}

void bootstrap();
