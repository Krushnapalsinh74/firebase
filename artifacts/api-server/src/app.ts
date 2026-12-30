import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import path from "path";
import { existsSync } from "fs";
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
app.use(cors());
app.use(express.json({ limit: "25mb" }));
app.use(express.urlencoded({ extended: true, limit: "25mb" }));

app.use("/api", router);

// Serve the built frontend in production
const frontendDist = path.resolve(process.cwd(), "../kpark-admin/dist/public");
if (existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get("/student/{*path}", (_req, res) => {
    res.sendFile(path.join(frontendDist, "student", "index.html"));
  });
  app.get("/student", (_req, res) => {
    res.sendFile(path.join(frontendDist, "student", "index.html"));
  });
  app.get("/kparkadmin/{*path}", (_req, res) => {
    res.sendFile(path.join(frontendDist, "kparkadmin", "index.html"));
  });
  app.get("/kparkadmin", (_req, res) => {
    res.sendFile(path.join(frontendDist, "kparkadmin", "index.html"));
  });
  // Fall through to index.html for SPA client-side routing
  app.get("/{*path}", (_req, res) => {
    res.sendFile(path.join(frontendDist, "index.html"));
  });
}

export default app;
