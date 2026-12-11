import { handleRoster } from "../server/handlers";
import { respond } from "./_http";
export const GET = () => respond(async () => handleRoster());
