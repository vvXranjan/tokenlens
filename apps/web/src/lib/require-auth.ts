import { headers } from "next/headers";
import { checkBasicAuth, isDemoReadOnly } from "./auth";

/** For server actions: never rely on proxy.ts alone for writes. */
export async function requireDashboardAuth(): Promise<string> {
  if (isDemoReadOnly()) throw new Error("This is a read-only demo. Run TokenLens yourself to change settings.");
  const auth = checkBasicAuth(
    (await headers()).get("authorization"),
    process.env.DASHBOARD_PASSWORD,
    process.env.NODE_ENV,
  );
  if (!auth.ok) throw new Error("Not authorized");
  return auth.user;
}
