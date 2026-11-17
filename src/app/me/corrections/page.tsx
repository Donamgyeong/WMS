import { PersonalShell } from "@/modules/dashboard/personal-shell";
import { CorrectionClient } from "@/modules/attendance/correction-client";
export default function CorrectionsPage() {
  return <PersonalShell current="/me/corrections"><CorrectionClient /></PersonalShell>;
}
