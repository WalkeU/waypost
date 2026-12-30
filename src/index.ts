import { loadConfig } from "./config.ts";
import { openDb } from "./db.ts";
import { createApp } from "./server.ts";

const config = loadConfig();
const db = openDb(config.dataDir);
const { server, auth } = createApp(db, config);

server.listen(config.port, () => {
  console.log(`Waypost is listening on port ${config.port}`);
  if (!config.adminHost) console.log("ADMIN_HOST is not set: the admin is reachable on every host that is not a page. Set it before you go online.");
  if (auth.setupCode) console.log(`Setup code for the first account: ${auth.setupCode}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
