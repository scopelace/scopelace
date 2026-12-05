import 'reflect-metadata';
import type { INestApplication, LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import express from 'express';
import { AppModule } from './app.module';
import { requireSession } from './auth/auth.middleware';
import { AuthService } from './auth/auth.service';
import type { AppConfig } from './config';
import { AUTOMATION_IMPORT_PATH, AUTOMATION_RESULTS_PATH } from './automation/automation.controller';
import { CLIENT_HEADER, INGEST_PATH, localOnly, singleQueryValues } from './security/local-only';
import { mountDashboard } from './web/dashboard-static';
import { RecordingLogger } from './system/recent-errors';

export async function createApp(config: AppConfig, logger?: LogLevel[] | false): Promise<INestApplication> {
  // The console logger also keeps the last errors (cleaned) for "Copy system details"; false keeps tests quiet.
  const recording = new RecordingLogger();
  if (Array.isArray(logger)) recording.setLogLevels(logger);
  const app = await NestFactory.create(AppModule.forRoot(config), {
    logger: logger === false ? false : recording,
    bodyParser: true,
  });
  app.use(localOnly(config));
  app.use(singleQueryValues);
  // The extension sends HAR batches larger than the JSON body limit, as raw bytes under their own type.
  app.use(INGEST_PATH, express.raw({ type: 'application/x-har+json', limit: config.maxUploadBytes }));
  // The command-line tool sends files of any kind as raw bytes.
  app.use(AUTOMATION_IMPORT_PATH, express.raw({ type: 'application/octet-stream', limit: config.maxUploadBytes }));
  app.use(AUTOMATION_RESULTS_PATH, express.raw({ type: 'application/octet-stream', limit: config.maxUploadBytes }));
  // After the local-only guard: every API call needs a signed-in session.
  app.use(requireSession(app.get(AuthService)));
  app.enableCors({
    origin: config.allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', CLIENT_HEADER],
    credentials: true,
  });
  app.setGlobalPrefix('api');
  mountDashboard(app.getHttpAdapter().getInstance());
  app.enableShutdownHooks();
  return app;
}
