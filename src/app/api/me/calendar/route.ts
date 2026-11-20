import { calendarHttp } from "@/modules/calendar/http";
export const GET = (request: Request) => calendarHttp(request);
