export type ManagementRow = { id: string; cells: string[]; employeeId?: string; workDate?: string; calculationId?: string; actualMinutes?: number; provisional?: boolean; allocationReasons?: string[]; allocation?: { actual: number | null; included: number | null; payable: number | null }; dates?: { from: string; to: string }; parentId?: string | null; dailyMinutes?: (number | null)[] };
export type ManagementSection = { title: string; columns: string[]; rows: ManagementRow[] };
export type ManagementData = {
  asOf: string; from: string; to: string;
  employees: { id: string; name: string; departmentId: string | null; department: string; payrollEligible?: boolean }[];
  departments: { id: string; name: string }[];
  /** 조회 기간에 적용되는 정책들의 휴무 요일. rest=모든 정책에서 휴무, mixed=정책에 따라 다름(0=일요일). */
  restWeekdays?: { rest: number[]; mixed: number[] };
  correctionTarget?: { hasSession: boolean };
  sections: ManagementSection[]; unavailable: string[];
};
export type ManagementQuery = { from: string; to: string; employeeId?: string; workDate?: string; calculationId?: string };
