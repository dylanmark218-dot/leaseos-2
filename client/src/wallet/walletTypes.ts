/**
 * The Driver Portfolio API's shapes, as the client receives them. Derived from the router, never
 * restated: a field the server renames fails the typecheck here rather than rendering blank.
 * Nothing in client code reads a portfolio table; every value below arrived through
 * `driverPortfolio.*`.
 */
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

type Out = inferRouterOutputs<AppRouter>["driverPortfolio"];
type In = inferRouterInputs<AppRouter>["driverPortfolio"];

export type MyWallet = Out["myWallet"];
export type WalletCardData = MyWallet["cards"][number];
export type WorkRequirement = MyWallet["requirementsForSomeWork"][number];
export type ExpiryAlertData = MyWallet["upcomingExpirations"][number];
export type CredentialHistory = Out["myCredentialHistory"];
export type CredentialSummaryData = NonNullable<CredentialHistory["current"]>;

export type OperatorReadiness = Out["operatorReadiness"];
export type OperatorPortfolio = Out["portfolio"];
export type AuditPage = Out["auditHistory"];
export type ExpiryDashboard = Out["expiryDashboard"];
export type QueueItem = Out["verificationQueue"][number];
export type Binding = Out["requirementList"][number];
export type BindingInput = In["requirementCreate"];
