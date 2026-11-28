import app from "./app";
import { logger } from "./lib/logger";
import { recoverInterruptedRuns } from "./lib/execution";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  const recover=()=>recoverInterruptedRuns().catch(()=>logger.warn("Could not check interrupted runs; will retry"));
  void recover();
  setInterval(recover,60000).unref();
});
