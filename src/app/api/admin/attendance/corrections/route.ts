import { correctionHttp } from "@/modules/attendance/correction-http";
export const GET = (request: Request) => correctionHttp(request, "admin");
export const POST = (request: Request) => correctionHttp(request, "admin");
