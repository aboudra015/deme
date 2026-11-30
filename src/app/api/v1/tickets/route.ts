import { createTicketEndpoint, listTicketsEndpoint } from "@/server/api/v1";

/** API REST v1 : liste et création de tickets (voir /api/v1/openapi.json). */
export const GET = (req: Request) => listTicketsEndpoint(req);
export const POST = (req: Request) => createTicketEndpoint(req);
