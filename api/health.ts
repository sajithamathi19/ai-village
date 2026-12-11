import { handleHealth } from "../server/handlers";
import { getEnv, respond } from "./_http";
export const GET = () => respond(() => handleHealth(getEnv()));
