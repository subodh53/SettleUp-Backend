import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

process.env.NO_LISTEN = '1';

const { createApp } = await import('../dist/main.js');
const app = await createApp();

const config = new DocumentBuilder()
  .setTitle('SettleUp API')
  .setDescription('SettleUp v1 HTTP API')
  .setVersion('1.0')
  .build();
const document = SwaggerModule.createDocument(app, config);

const outputDirectory = path.resolve('../frontend/src/api/generated');
await mkdir(outputDirectory, { recursive: true });
await writeFile(
  path.join(outputDirectory, 'openapi.json'),
  `${JSON.stringify(document, null, 2)}\n`,
);

await app.close();
console.log(`Wrote OpenAPI document to ${outputDirectory}`);
