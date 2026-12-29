import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { configureApp } from './app.configure';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  await app.listen(Number(process.env.PORT ?? 3001), '0.0.0.0');
}

void bootstrap();
