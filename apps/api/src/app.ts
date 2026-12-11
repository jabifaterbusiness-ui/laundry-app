import express from "express";
import cors from "cors";
import helmet from "helmet";
import { config } from "./config/index.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { asyncHandler } from "./middleware/async-handler.js";
import { requestContext } from "./middleware/request-context.js";
import { createHttpRequestLogger, createJsonBodyParser } from "./lib/http-request-logger.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { auditRouter } from "./modules/audit/audit.routes.js";
import { businessesRouter } from "./modules/businesses/businesses.routes.js";
import { customersRouter } from "./modules/customers/customers.routes.js";
import { migrationsRouter } from "./modules/migrations/migrations.routes.js";
import { cloudOAuthCallbackController } from "./modules/migrations/backup-cloud.controller.js";
import { ordersRouter } from "./modules/orders/orders.routes.js";
import { garmentsRouter } from "./modules/garments/garments.routes.js";
import { invoicesRouter } from "./modules/invoices/invoices.routes.js";
import { inventoryRouter } from "./modules/inventory/inventory.routes.js";
import { branchesRouter } from "./modules/branches/branches.routes.js";
import { paymentsRouter } from "./modules/payments/payments.routes.js";
import { servicesRouter } from "./modules/services/services.routes.js";
import { colorsRouter } from "./modules/colors/colors.routes.js";
import iousRouter from "./modules/payroll/ious.routes.js";
import loansRouter from "./modules/payroll/loans.routes.js";
import repaymentsRouter from "./modules/payroll/repayments.routes.js";
import compensationRouter from "./modules/payroll/compensation.routes.js";
import expensesRouter from "./modules/expenses/expenses.routes.js";
import payrollRouter from "./modules/payroll/payroll.routes.js";
import { permissionsRouter } from "./modules/permissions/permissions.routes.js";
import { reportsRouter } from "./modules/reports/reports.routes.js";
import { financialStatementDeliveryRouter } from "./modules/reports/financial-statement-delivery.routes.js";
import { operationalReportDeliveryRouter } from "./modules/reports/operational-report-delivery.routes.js";
import { searchRouter } from "./modules/search/search.routes.js";
import { quickOperationsRouter } from "./modules/quick-operations/quick-operations.routes.js";
import { usersRouter } from "./modules/users/users.routes.js";
import { staffAccessRouter } from "./modules/staff-access/staff-access.routes.js";
import { syncRouter } from "./modules/sync/sync.routes.js";
import { whatsappRouter } from "./modules/whatsapp/whatsapp.routes.js";
import { whatsappConnectionsRouter } from "./modules/whatsapp/whatsapp-connections.routes.js";
import { whatsappInboxRouter } from "./modules/whatsapp/whatsapp-inbox.routes.js";
import { setupRouter } from "./modules/setup/setup.routes.js";
import { businessRegistrationRouter } from "./modules/business-registration/business-registration.routes.js";
import { requireAuth, requireBusinessContext, requirePlatformBusinessContext } from "./modules/auth/auth.middleware.js";
import { requireActiveBusinessSubscription } from "./modules/subscriptions/subscriptions.middleware.js";
import { subscriptionsRouter } from "./modules/subscriptions/subscriptions.routes.js";
import { platformRouter } from "./modules/platform/platform.routes.js";
import { inboxRouter } from "./modules/inbox/inbox.routes.js";
import { requirePlatformOperational } from "./modules/platform/platform-controls.middleware.js";
import { subscriptionPaymentWebhookRouter } from "./modules/subscriptions/subscription-payment-webhook.routes.js";
import { communicationsRouter } from "./modules/communications/communications.routes.js";
import { chatRouter } from "./modules/chat/chat.routes.js";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: config.cors.origin, credentials: true }));
  app.use(requestContext);
  app.use(createHttpRequestLogger({ autoLogging: !config.isTest }));
  // Preserve original request bytes only for signed payment and WhatsApp webhooks.
  app.use(createJsonBodyParser());

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", env: config.env });
  });

  const v1 = express.Router();

  // Routes that must remain available when a business subscription expires.
  // Subscription management must remain reachable so an owner can renew.
  v1.use("/auth", authRouter);
  v1.use("/setup", setupRouter);
  v1.use("/business-registration", businessRegistrationRouter);
  v1.use("/subscriptions", subscriptionsRouter);
  v1.get("/migrations/backup/cloud/oauth/callback", cloudOAuthCallbackController);
  v1.use("/migrations", migrationsRouter);
  v1.use("/whatsapp", whatsappRouter);
  // Platform Owner / Super-Admin routes intentionally bypass tenant context.
  // The platform router itself requires authenticated PLATFORM_ADMIN access.
  v1.use("/platform", platformRouter);
  // Inbox remains available for subscription renewal and suspension notices.
  v1.use("/inbox", requireAuth, inboxRouter);
  // Payment-provider webhooks are authenticated by provider signatures, not user JWTs.
  v1.use("/webhooks", subscriptionPaymentWebhookRouter);

  // Normal tenant operations require an active subscription.
  // Apply the boundary only to known tenant route prefixes so unknown
  // /api/v1/* requests can reach the application's 404 handler.
  const mountProtectedTenantRoute = (
    path: string,
    router: express.Router,
    contextMiddleware = requireBusinessContext,
  ) => {
    v1.use(
      path,
      requireAuth,
      asyncHandler(requirePlatformOperational),
      contextMiddleware,
      requireActiveBusinessSubscription,
      router,
    );
  };

  mountProtectedTenantRoute("/businesses", businessesRouter);
  mountProtectedTenantRoute("/branches", branchesRouter, requirePlatformBusinessContext);
  mountProtectedTenantRoute("/customers", customersRouter);
  mountProtectedTenantRoute("/audit", auditRouter);
  mountProtectedTenantRoute("/services", servicesRouter);
  mountProtectedTenantRoute("/communications", communicationsRouter);
  mountProtectedTenantRoute("/chat", chatRouter);
  mountProtectedTenantRoute("/whatsapp/connection", whatsappConnectionsRouter);
  mountProtectedTenantRoute("/whatsapp/inbox", whatsappInboxRouter);
  mountProtectedTenantRoute("/colors", colorsRouter);
  mountProtectedTenantRoute("/orders", ordersRouter);
  mountProtectedTenantRoute("/garments", garmentsRouter);
  mountProtectedTenantRoute("/invoices", invoicesRouter);
  mountProtectedTenantRoute("/inventory", inventoryRouter);
  mountProtectedTenantRoute("/payments", paymentsRouter);
  mountProtectedTenantRoute("/payroll/ious", iousRouter);
  mountProtectedTenantRoute("/payroll/loans", loansRouter);
  mountProtectedTenantRoute("/payroll/repayments", repaymentsRouter);
  mountProtectedTenantRoute("/payroll/compensation", compensationRouter);
  mountProtectedTenantRoute("/expenses", expensesRouter);
  mountProtectedTenantRoute("/payroll", payrollRouter);
  mountProtectedTenantRoute("/permissions", permissionsRouter);
  mountProtectedTenantRoute("/reports", reportsRouter);
  mountProtectedTenantRoute("/reports/financial-statement-delivery", financialStatementDeliveryRouter);
  mountProtectedTenantRoute("/reports/operational-delivery", operationalReportDeliveryRouter);
  mountProtectedTenantRoute("/search", searchRouter);
  mountProtectedTenantRoute("/quick-operations", quickOperationsRouter);
  mountProtectedTenantRoute("/users", usersRouter);
  mountProtectedTenantRoute("/staff-access", staffAccessRouter);
  mountProtectedTenantRoute("/sync", syncRouter);

  app.use("/api/v1", v1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
