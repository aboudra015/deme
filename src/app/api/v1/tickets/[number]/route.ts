import { getTicketEndpoint, updateTicketEndpoint } from "@/server/api/v1";

export async function GET(req: Request, ctx: RouteContext<"/api/v1/tickets/[number]">) {
  return getTicketEndpoint(req, (await ctx.params).number);
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/tickets/[number]">) {
  return updateTicketEndpoint(req, (await ctx.params).number);
}
