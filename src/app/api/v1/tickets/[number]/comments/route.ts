import { addCommentEndpoint } from "@/server/api/v1";

export async function POST(req: Request, ctx: RouteContext<"/api/v1/tickets/[number]/comments">) {
  return addCommentEndpoint(req, (await ctx.params).number);
}
