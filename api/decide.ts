import { handleDecide } from "../server/handlers";
import { clientOf, getEnv, readBody, respond } from "./_http";
export const POST = (req: Request) => respond(async () => handleDecide(await readBody(req), clientOf(req), getEnv()));
