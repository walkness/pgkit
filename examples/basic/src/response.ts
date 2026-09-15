import type { PgKitResponseAdapter } from "@pgkit/core";

/** Connect the framework-neutral protocol to Grafserv's Node HTTP response. */
export const nodeResponsePlugin: GraphileConfig.Plugin = {
  name: "BasicNodeResponsePlugin",
  version: "0.0.0",
  grafserv: {
    middleware: {
      processRequest(next, { requestDigest }) {
        const node = requestDigest.requestContext.node;
        if (!node) throw new Error("Expected a Node HTTP request context");
        const { res } = node;
        const response: PgKitResponseAdapter = {
          get committed() {
            return res.headersSent;
          },
          setHeader(name, value) {
            res.setHeader(name, value);
          },
          appendHeader(name, value) {
            res.appendHeader(name, value);
          },
          appendCookie(cookie) {
            res.appendHeader("set-cookie", cookie);
          },
        };
        requestDigest.requestContext.pgKitResponse = response;
        return next();
      },
    },
  },
};
