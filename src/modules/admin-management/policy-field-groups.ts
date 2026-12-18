import type { basePolicyFields, choices, numberSettings, decimalSettings } from "@/modules/policy/settings";
type Group = { title: string; base: (keyof typeof basePolicyFields)[]; choices: (keyof typeof choices)[]; numbers: (keyof typeof numberSettings)[]; decimals: (keyof typeof decimalSettings)[] };
export const policyFieldGroups: Group[] = [
  { title: "기본 근무·반차", base: ["clockInFrom", "clockInTo", "dailyWorkMinutes", "breakMinutes", "halfDayWorkMinutes", "quarterDayWorkMinutes"], choices: ["halfDayOvertime", "quarterDayOvertime"], numbers: ["halfDayBreakMinutes", "quarterDayBreakMinutes"], decimals: [] },
  { title: "임금·연장·야간", base: ["regularMultiplier", "overtimeMultiplier", "nightOvertimeMultiplier"], choices: ["allocation", "nonOvertimeNight", "rounding", "monthAttribution", "taxScope"], numbers: ["nightEndHour"], decimals: ["nightPremium", "nightOvertimeAddition", "minimumHourlyWage"] },
  { title: "휴일", base: [], choices: ["holidayInclusion", "holidaySource"], numbers: [], decimals: ["holidayPremium"] },
  { title: "승인·정정·주간 관리", base: [], choices: ["overtimeApproval", "correctionApproval"], numbers: ["weekStartsOn", "weeklyRequiredMinutes", "weeklyAlertMinutes"], decimals: [] },
];
