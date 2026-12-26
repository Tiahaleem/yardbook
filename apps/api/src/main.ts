import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { SignedIn } from './auth.js';
import { BillingController, PaystackWebhookController } from './billing.controller.js';
import { BoardController } from './board.controller.js';
import { NotificationsController } from './notifications.js';
import { SearchController } from './search.controller.js';
import { LinksController, SharedController } from './share.controller.js';
import { PracticeController } from './practice.controller.js';
import { GoalsController } from './goals.controller.js';
import { RemindersController } from './reminders.controller.js';
import { ExportsController } from './exports.controller.js';
import { PricesController, StatementController } from './statement.controller.js';
import { CompaniesController } from './companies.controller.js';
import { config } from './config.js';
import { CustomersController } from './customers.controller.js';
import { Database } from './database.js';
import { DeliveriesController } from './deliveries.controller.js';
import { OrdersController } from './orders.controller.js';
import { PaymentsController } from './payments.controller.js';
import { ReportsController } from './reports.controller.js';
import { ProblemFilter } from './problem.js';
import { ProductsController } from './products.controller.js';
import { InvitationsController, StaffController } from './staff.controller.js';

@Controller('health')
class HealthController {
  @Get() check() { return { ok: true }; }
}

@Module({
  controllers: [HealthController, CompaniesController, StaffController, InvitationsController, ProductsController, CustomersController, OrdersController, PaymentsController, DeliveriesController, ReportsController, BillingController, PaystackWebhookController, BoardController, NotificationsController, SearchController, LinksController, SharedController, PracticeController, GoalsController, RemindersController, ExportsController, StatementController, PricesController],
  providers: [Database, SignedIn],
})
class AppModule {}

// A simple limit against someone hammering the server: 300 requests a minute from one address (changeable in settings).
function slowDown() {
  const seen = new Map<string, number>();
  setInterval(() => seen.clear(), 60_000).unref();
  return (request: Request, response: Response, next: NextFunction) => {
    const count = (seen.get(request.ip ?? '') ?? 0) + 1;
    seen.set(request.ip ?? '', count);
    if (count > config.REQUESTS_PER_MINUTE) {
      response.status(429).json({ code: 'SLOW_DOWN', message: 'Too many tries. Wait a minute and try again.' });
      return;
    }
    next();
  };
}

// rawBody keeps an exact copy of each request, so Paystack's signature on a webhook can be checked.
const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'], rawBody: true });
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.useBodyParser('json', { limit: '100kb' });
app.enableCors({ origin: config.WEB_ORIGIN, methods: ['GET', 'POST', 'PATCH'], allowedHeaders: ['authorization', 'content-type'] });
app.use(slowDown());
app.use((_: Request, response: Response, next: NextFunction) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.useGlobalFilters(new ProblemFilter());
app.enableShutdownHooks();
await app.listen(config.PORT, config.HOST);
console.log(`Backend is ready on port ${config.PORT}`);
