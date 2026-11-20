import { settlementHttp } from "@/modules/settlement/http";
export function GET(request: Request) { return settlementHttp(request, "period"); }
