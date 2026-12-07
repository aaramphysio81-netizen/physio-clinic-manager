import { handle } from "hono/vercel";
import { app } from "../server/_core/index";

export default handle(app);