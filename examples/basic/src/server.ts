import { createServer } from "node:http";
import { postgraphile } from "postgraphile";
import { makePgService } from "postgraphile/adaptors/pg";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { grafserv } from "postgraphile/grafserv/node";
import { auth } from "./auth.js";
import { nodeResponsePlugin } from "./response.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:54329/pgkit_example";

const preset: GraphileConfig.Preset = {
  extends: [PostGraphileAmberPreset, auth.postgraphile.preset],
  plugins: [nodeResponsePlugin],
  pgServices: [
    makePgService({
      connectionString,
      schemas: ["app"],
    }),
  ],
  grafserv: {
    graphqlPath: "/graphql",
    graphiql: true,
  },
};

const postgraphileInstance = postgraphile(preset);
const server = createServer();
await postgraphileInstance.createServ(grafserv).addTo(server);

server.listen(5678, "127.0.0.1", () => {
  console.log("GraphQL: http://localhost:5678/graphql");
});

async function close(): Promise<void> {
  server.close();
  await postgraphileInstance.release();
  await auth.close();
}

process.once("SIGINT", () => void close());
process.once("SIGTERM", () => void close());
