import { defineConfig, loadEnv } from "vite";
import chatHandler from "./api/chat.js";
import airtimeHandler from "./api/airtime.js";
import accountHandler from "./api/account.js";
import agentRequestsHandler from "./api/agent-requests.js";
import agentRegistrationHandler from "./api/agent-registration.js";
import notificationsHandler from "./api/notifications.js";
import referralsHandler from "./api/referrals.js";
import authHandler from "./api/auth.js";
import agentVaultHandler from "./api/agent-vault.js";
import textileCorridorHandler from "./api/textile-corridor.js";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  for (const [key, value] of Object.entries(env)) {
    if (process.env[key] == null) process.env[key] = value;
  }

  return {
    plugins: [{
      name: "agentvtu-local-chat-api",
      configureServer(server) {
        server.middlewares.use("/api/chat", (req, res, next) => {
          chatHandler(req, res).catch(next);
        });
        server.middlewares.use("/api/auth", (req, res, next) => {
          authHandler(req, res).catch(next);
        });
        server.middlewares.use("/api/airtime", (req, res, next) => {
          airtimeHandler(req, res).catch(next);
        });
        server.middlewares.use("/api/account", (req, res, next) => {
          accountHandler(req, res).catch(next);
        });
        server.middlewares.use("/api/notifications", (req, res, next) => {
          notificationsHandler(req, res).catch(next);
        });
        server.middlewares.use("/api/referrals", (req, res, next) => {
          referralsHandler(req, res).catch(next);
        });
        server.middlewares.use("/api/agent-vault", (req, res, next) => {
          agentVaultHandler(req, res).catch(next);
        });
        server.middlewares.use("/api/textile-corridor", (req, res, next) => {
          textileCorridorHandler(req, res).catch(next);
        });
        server.middlewares.use("/api/agent-registration", (req, res, next) => {
          agentRegistrationHandler(req, res).catch(next);
        });
        server.middlewares.use((req, res, next) => {
          if (!req.url?.startsWith("/api/agent-requests")) return next();
          agentRequestsHandler(req, res).catch(next);
        });
      },
    }],
  };
});
