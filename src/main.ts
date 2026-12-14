import { NestFactory } from '@nestjs/core';
import { AppModule, ObserveInstrument } from './app.module.js';

export function createApp() {
  return NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
}

if (process.env.NO_LISTEN !== '1') {
  const app = await createApp();
  await app.listen(process.env.PORT ?? 3000);
}
