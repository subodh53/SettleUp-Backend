import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule, ObserveInstrument } from './app.module.js';

export async function createApp() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });

  const swaggerEnabled =
    process.env.SWAGGER_ENABLED === '1' ||
    process.env.NODE_ENV !== 'production';
  if (swaggerEnabled) {
    const config = new DocumentBuilder()
      .setTitle('SettleUp API')
      .setDescription('SettleUp v1 HTTP API. Authenticated routes use the sid session cookie.')
      .setVersion('1.0')
      .addCookieAuth('sid')
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });
  }

  return app;
}

if (process.env.NO_LISTEN !== '1') {
  const app = await createApp();
  await app.listen(process.env.PORT ?? 3000);
}
