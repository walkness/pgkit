import { ApolloLink } from "@apollo/client/link";
import { Observable } from "rxjs";
import type { DirectExecutor } from "./executor.js";

export interface PostGraphileDirectLinkOptions {
  readonly execute: DirectExecutor;
  /** Resolve trusted host context for each operation, independently of Apollo's client context. */
  readonly requestContext?: (
    operation: ApolloLink.Operation,
  ) => Partial<Grafast.RequestContext> | Promise<Partial<Grafast.RequestContext>>;
}

/** Apollo terminating link for an application-owned PostGraphile executor. */
export class PostGraphileDirectLink extends ApolloLink {
  constructor(options: PostGraphileDirectLinkOptions) {
    super(
      (operation) =>
        new Observable((observer) => {
          void Promise.resolve()
            .then(async () => {
              if (observer.closed) return;
              const requestContext = (await options.requestContext?.(operation)) ?? {};
              if (observer.closed) return;
              const result = await options.execute({
                document: operation.query,
                variables: operation.variables,
                ...(operation.operationName ? { operationName: operation.operationName } : {}),
                requestContext,
              });
              if (observer.closed) return;
              observer.next(result);
              observer.complete();
            })
            .catch((error: unknown) => {
              if (!observer.closed) observer.error(error);
            });
        }),
    );
  }
}
