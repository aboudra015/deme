import { listAssetsEndpoint } from "@/server/api/v1";

export const GET = (req: Request) => listAssetsEndpoint(req);
