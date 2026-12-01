"use server";

import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "../../src/db/client";
import { approvals } from "../../src/db/schema";
import { isUuid } from "../../src/lib/format";
import { requireDashboardAuth } from "../../src/lib/require-auth";

async function decide(form: FormData, status: "approved" | "denied") {
  const user = await requireDashboardAuth();
  const id = String(form.get("id") ?? "");
  if (!isUuid(id)) redirect("/approvals");
  // Only pending approvals can be decided; a decision is final.
  await getDb()
    .update(approvals)
    .set({ status, decidedBy: user, decidedAt: new Date() })
    .where(and(eq(approvals.id, id), eq(approvals.status, "pending")));
  redirect("/approvals");
}

export async function approve(form: FormData) {
  await decide(form, "approved");
}

export async function deny(form: FormData) {
  await decide(form, "denied");
}
