import { headers } from "next/headers";
import { checkBasicAuth } from "./auth";

/** For server actions: never rely on proxy.ts alone for writes. */
export async function requireDashboardAuth(): Promise<string> {
  const auth = checkBasicAuth(
    (await headers()).get("authorization"),
    process.env.DASHBOARD_PASSWORD,
    process.env.NODE_ENV,
  );
  if (!auth.ok) throw new Error("Not authorized");
  return auth.user;
}
