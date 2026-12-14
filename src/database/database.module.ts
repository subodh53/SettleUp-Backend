import {
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import knex, { type Knex } from 'knex';
import configs from './knex.config.js';
import { KNEX } from './database.tokens.js';

function selectConfig(): Knex.Config {
  const environment = process.env.NODE_ENV ?? 'development';
  const config = configs[environment] ?? configs['development'];
  if (!config) {
    throw new Error(`No Knex configuration for ${environment}`);
  }
  return config;
}

@Injectable()
class DatabaseLifecycleService implements OnApplicationShutdown {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  async onApplicationShutdown(): Promise<void> {
    await this.knex.destroy();
  }
}

@Module({
  providers: [
    {
      provide: KNEX,
      useFactory: (): Knex => knex(selectConfig()),
    },
    DatabaseLifecycleService,
  ],
  exports: [KNEX],
})
export class DatabaseModule {}
