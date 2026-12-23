import { getDashboardPayload } from "@/lib/dashboard-data";
import { DashboardShell } from "@/components/dashboard-shell";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function HomePage() {
  const initialData = await getDashboardPayload("10Y");
  return <DashboardShell initialData={initialData} />;
}
