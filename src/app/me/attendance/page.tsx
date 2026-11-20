import { PersonalShell } from "@/modules/dashboard/personal-shell";
import { PersonalView } from "@/modules/calendar/personal";
import { personalQuery, type PersonalParams } from "@/modules/calendar/personal-ui";
import { workDate } from "@/modules/attendance/domain";
export default async function Page({ searchParams }: { searchParams: Promise<PersonalParams> }) {
  const params = await searchParams;
  const initial = personalQuery(params, workDate(new Date()));
  return <PersonalShell current="/me/attendance"><PersonalView mode="attendance" key={`${initial.from}-${initial.to}-${initial.date}-${initial.view}`} initial={initial} focusDetail={typeof params.date === "string"} /></PersonalShell>;
}
