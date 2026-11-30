import { statusEndpoint } from "@/server/api/v1";

export const GET = (req: Request) => statusEndpoint(req);
