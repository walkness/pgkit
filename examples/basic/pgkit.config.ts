import { definePgKitConfig } from "@pgkit/core";
import { auth } from "./src/auth.ts";

export default definePgKitConfig({
  migrations: { providers: [auth.integration] },
});
