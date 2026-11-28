import express, { type Express, type ErrorRequestHandler } from "express";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import { CLERK_PROXY_PATH, clerkProxyMiddleware, getClerkProxyHost } from "./middlewares/clerkProxyMiddleware";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.set("trust proxy", 1);
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
// Browser API requests are same-origin; never enable arbitrary credentialed origins.
app.use(cors({ origin: false }));
app.use(express.json({ limit: "32kb" }));
app.use(express.urlencoded({ extended: true }));
if(process.env.CLERK_SECRET_KEY && process.env.CLERK_PUBLISHABLE_KEY) {
  app.use(clerkMiddleware((req) => ({
    publishableKey: publishableKeyFromHost(getClerkProxyHost(req) ?? "", process.env.CLERK_PUBLISHABLE_KEY),
  })));
}

app.use("/api", router);
const handleError: ErrorRequestHandler = (error, req, res, _next) => {
  if(res.headersSent) {res.end();return;}
  const validation = error?.name === "ZodError" || error?.type === "entity.parse.failed";
  const tooLarge = error?.type === "entity.too.large";
  req.log.warn({errorType: error?.name}, "Request could not complete");
  res.status(tooLarge?413:validation?400:503).json({error:tooLarge ? "Notes are too large. Keep them in the editor and shorten to 12,000 characters."
    :validation?"Invalid request. Check your planning settings; your notes have not been cleared."
    :"The database or service is temporarily unavailable. Your editor notes have not been cleared. Please retry."});
};
app.use(handleError);

export default app;
