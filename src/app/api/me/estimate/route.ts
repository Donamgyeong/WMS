import { personalHttp } from "@/modules/calendar/personal-http";
export const GET = (request: Request) => personalHttp(request, true);
