import { createApp } from './app.js';
import { EnvError, parseEnv, type Env } from './config/env.js';
import { createLogger } from './config/logger.js';

const loadEnv = (): Env => {
  try {
    return parseEnv(process.env);
  } catch (error) {
    if (error instanceof EnvError) {
      process.stderr.write(`Invalid environment configuration:\n${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
};

const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL });
const app = createApp({ env, logger });

app.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'server listening');
});
