import { getDashboardPayload } from "@/lib/dashboard-data";
import { parseTimeRange } from "@/lib/time-range";
import { DashboardShell } from "@/components/dashboard-shell";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function HomePage({ searchParams }: { searchParams: Promise<{ range?: string | string[] }> }) {
  const { range } = await searchParams;
  const initialData = await getDashboardPayload(parseTimeRange(Array.isArray(range) ? range[0] : range));
  return <DashboardShell initialData={initialData} />;
}
