import { Router, type IRouter } from "express";
import healthRouter from "./health";
import dashboardRouter from "./dashboard";
import inventoryRouter from "./inventory";
import purchasesRouter from "./purchases";
import salesRouter from "./sales";
import customersRouter from "./customers";
import suppliersRouter from "./suppliers";
import employeesRouter from "./employees";
import financeRouter from "./finance";
import aiRouter from "./ai";
import driveRouter from "./drive";
import googleRouter from "./google";
import beneficiariesRouter from "./beneficiaries";
import loanObligationsRouter from "./loanObligations";
import payflowCentralRouter from "./payflowCentral";
import adminRouter from "./admin";
import { requireAdmin } from "../lib/adminAuth";

const router: IRouter = Router();

router.use(healthRouter);
router.use(dashboardRouter);
router.use(inventoryRouter);
router.use(purchasesRouter);
router.use(salesRouter);
router.use(customersRouter);
router.use(suppliersRouter);
router.use(employeesRouter);
router.use(financeRouter);
router.use(aiRouter);
router.use(beneficiariesRouter);
router.use(loanObligationsRouter);
router.use(payflowCentralRouter);

// Owner login/logout/session — public so the client can authenticate.
router.use(adminRouter);

// Drive proxies the owner's private Google Drive — gate every /drive/* route and
// the Google connect/status/disconnect management routes behind the owner login.
// /google/callback is intentionally NOT gated (Google redirects to it; it is
// protected by the signed CSRF state cookie set during /google/connect).
router.use("/drive", requireAdmin);
router.use(["/google/connect", "/google/status", "/google/disconnect"], requireAdmin);
router.use(driveRouter);
router.use(googleRouter);

export default router;
