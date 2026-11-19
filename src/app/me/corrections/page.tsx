import { PersonalShell } from "@/modules/dashboard/personal-shell";
import { CorrectionClient } from "@/modules/attendance/correction-client";
import { safePersonalReturn, type PersonalParams } from "@/modules/calendar/personal-ui";
export default async function CorrectionsPage({ searchParams }: { searchParams: Promise<PersonalParams> }) {
  const params = await searchParams;
  const single = (key: string) => typeof params[key] === "string" ? params[key] as string : undefined;
  return <PersonalShell current="/me/corrections"><CorrectionClient initialSessionId={single("sessionId")} initialWorkDate={single("workDate")} returnTo={safePersonalReturn(single("returnTo"))} /></PersonalShell>;
}
