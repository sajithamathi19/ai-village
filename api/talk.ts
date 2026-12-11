import { handleTalk } from "../server/handlers";
import { clientOf, getEnv, readBody, respond } from "./_http";
export const POST = (req: Request) => respond(async () => handleTalk(await readBody(req), clientOf(req), getEnv()));
