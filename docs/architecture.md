# Gastely Web Architecture

## Implemented foundation

The current application has a small `core/` layer and no domain features yet. It provides application-wide configuration, HTTP infrastructure, authentication API transport and login orchestration. The root component remains a routing shell; no business screens, card functionality, guards, or interceptors are implemented.

```
src/app/
├── core/
│   └── config/
│       └── api.config.ts
├── app.config.ts
└── app.routes.ts
```

## Planned feature-based architecture

As the application grows, code is organized by responsibility:

- `core/`: application-wide infrastructure such as configuration, HTTP cross-cutting concerns, authentication infrastructure, guards, and interceptors.
- `shared/`: reusable, domain-independent UI components, directives, pipes, and utilities.
- `layout/`: application shells and navigation composition.
- `features/`: lazy-loaded business domains, each owning its components, services, models, and local state.

`features/` can depend on `core/` and `shared/`; `layout/` can compose features through routing; `shared/` must not depend on a business feature; and `core/` must not depend on features. No empty directories are committed for planned layers.

## HTTP configuration

`provideHttpClient()` is registered in `app.config.ts` alongside the existing browser error listener and router providers. This is the standalone Angular 21 HTTP API; `HttpClientModule` is not used.

`core/config/api.config.ts` exports the typed `apiConfiguration` constant. It is the single browser-facing source for service prefixes:

| Service      | Frontend base URL   | Development target      |
| ------------ | ------------------- | ----------------------- |
| Auth Service | `/api/auth-service` | `http://localhost:8080` |
| Card Service | `/api/card-service` | `http://localhost:8081` |

The prefixes are intentionally relative. Future domain services should import this configuration and append only backend paths confirmed by the relevant OpenAPI contract. There is no generic HTTP wrapper, authentication interceptor, token storage, or retry logic at this stage.

## Authentication API transport

`AuthApiService` provides typed HTTP operations for login, refresh and logout. Logout explicitly sends the supplied access token as a Bearer credential; login and refresh do not add authorization headers. The service does not manage sessions, persist tokens, retry requests or handle errors on behalf of callers. Refresh token rotation is performed by the backend.

The updated Auth Service OpenAPI contract declares all four `AuthResponse` properties required: `accessToken`, `refreshToken`, `tokenType` (`Bearer`), and `expiresIn` (the configured access token lifetime in seconds). Login and refresh return HTTP 200; logout returns HTTP 204 without a body. Refresh tokens are sent in the request body, and the backend rotates them.

Documented errors use `application/problem+json`, including a stable `code` and optional `fieldErrors`. The transport propagates the original HTTP error, including status, body and headers such as `Retry-After`, `X-Request-Id`, and, when supplied, `WWW-Authenticate`. It does not interpret these values. TypeScript types alone do not validate network responses.

Angular HTTP testing utilities verify requests, responses and error propagation using mocks; these are not real backend integration tests. The updated OpenAPI file was compared with the local Auth Service source; the running service was not reachable during this verification.

## Session management

`SessionStore` keeps a single immutable session in a private Angular signal, entirely in memory. It atomically replaces the access and refresh token pair and the estimated access token expiration, exposes local session presence and the access token through computed signals, and makes the refresh token available only through an infrastructure-oriented method. Clearing the store discards the entire local session. Reloading the page loses the session; in-memory storage does not protect tokens from malicious scripts running in the application origin.

Before a session is established or replaced, a pure function validates the unknown response, checks safe integer arithmetic and builds a frozen internal model. Invalid input leaves the previous state unchanged. In the future, authentication orchestration must decide whether to discard that state after an invalid refresh response, since the backend may already have rotated the refresh token.

Expiration is estimated as the request start time in Unix milliseconds plus `expiresIn` seconds, reducing overestimation from network latency. Zero is accepted and makes the access token immediately unusable by the explicit time query. This is an estimate, not the JWT `exp` claim or a guarantee of server-side validity; clock changes and network timing can affect it. Session presence does not imply that the access token is usable or that the refresh token is valid. No timers or automatic refresh are implemented.

The session contains no tenant configuration or decoded claims. The configured tenant slug remains in runtime configuration. Future authentication orchestration is responsible for capturing request start time, coordinating refresh, preventing stale asynchronous responses from restoring cleared or replaced sessions, and deciding how to handle invalid responses and expired tokens.

The session and an opaque revision identity are held together in the same private signal. Each successful establishment and every clear, including repeated clears of an empty store, creates a new identity. Authentication infrastructure can capture the current revision and conditionally establish or clear the session; stale revisions are rejected without validating the response or changing state. Validation failure against the current revision preserves both the session and revision. Future authentication orchestration must use these operations to coordinate asynchronous work; HTTP concurrency control and single-flight refresh are not implemented by the store.

## Authentication orchestration

`AuthService` coordinates login using `AuthApiService`, `SessionStore`, and runtime configuration. Callers provide only `LoginCredentials` (email and password); the configured tenant slug is added to the HTTP `LoginRequest`. The service exposes local session presence and a read-only login-in-progress signal, not authentication tokens.

Login is lazy: each subscription independently checks for an existing session or active login, captures the session revision and request start time, and initiates an HTTP request. A concurrent login or an existing session is rejected with a local `LoginError`. A response whose revision is no longer current is rejected as `stale-login`; it cannot restore or overwrite a changed session. Successful responses are validated and committed by the store, while HTTP and validation errors are propagated unchanged.

Login has a 15-second timeout and no retry. Unsubscribing cancels the local subscription and releases the in-progress state. Timeout or cancellation does not guarantee that the backend stopped processing the request or issuing tokens. Multiple subscriptions to the same login observable are independent attempts; overlapping subscriptions are rejected, and a later subscription checks the then-current session and operation state.

Refresh is explicit and lazy: calling `refresh()` alone does not read session data or initiate HTTP. On first subscription, each returned observable binds to the active refresh for the current session revision, or starts one. Concurrent calls share a single operation and session update. Once bound, the same observable replays its terminal success or error without starting another HTTP request; a new call after completion may start a new operation using the latest token. The shared operation continues after all subscribers unsubscribe, up to a single 15-second timeout. No automatic retry is performed.

`isRefreshing` indicates an active operation associated with the current session revision. A response from an older revision cannot replace a newer session; a failed operation clears only its originating revision. All refresh failures, including timeouts, network errors, rate limiting and invalid responses, conservatively clear the originating session because the backend may have rotated the refresh token even if no usable response arrived. A successful refresh can return `expiresIn` zero, so rotation success does not guarantee an access token is temporally usable. The store's expiration is only an estimate.

`logout()` returns a lazy, shared `Observable<LogoutResult>` and exposes a read-only `isLoggingOut` signal. On subscription it immediately clears local session state and invalidates pending login responses. Concurrent logout calls share the operation; the same bound observable replays its terminal result. Once started, coordination continues even if all consumers unsubscribe. New login and refresh operations are rejected while logout is active.

With an active refresh for the session being closed, logout waits for that operation without cancelling it. A valid rotated pair is handed directly and temporarily to remote revocation, never restored in the store or placed in terminal replay buffers. Public refresh consumers receive `stale-refresh`, not session-renewal success. A failed, timed-out or invalid refresh leaves remote revocation unconfirmed and the previous refresh token is not reused. Without an active refresh, the captured pair is used for remote revocation even if the locally estimated access token expiry has passed. No additional refresh or retry is attempted.

`LogoutResult.serverRevocation` is `confirmed` only when the logout endpoint succeeds, `not-attempted` when no session or pending login exists, or `unconfirmed` with the original failure cause. A pending login with no available token pair produces `unconfirmed` with an identifiable local cause: cancelling observation cannot guarantee the backend did not issue tokens. Login remains in progress until its own completion, cancellation or timeout, and a stale response cannot restore the cleared session. Each remote logout request has a 15-second timeout; logout waiting on refresh can also take the remaining refresh timeout. A confirmed endpoint response does not guarantee global invalidation in downstream services. Interceptors, guards and periodic or automatic refresh are not implemented.

## Runtime configuration

The public `config.json` contains only `tenantSlug`, initially `gastely`. It is loaded once during application initialization by `RuntimeConfigService`, using a relative URL resolved against the document base URL. The Angular initializer waits for loading and validation before bootstrap completes. A five-second timeout, HTTP/network failures, invalid JSON or an invalid shape reject initialization without a fallback; the bootstrap error handler displays a generic accessible message.

The service uses `HttpBackend` directly so future authentication interceptors cannot block configuration loading. It requests cache revalidation using `Cache-Control: no-cache`; deployment infrastructure must enforce an appropriate response cache policy, including for proxies and service workers. Configuration changes apply after a new application initialization and do not require rebuilding the bundle.

Validation requires a non-blank string, preserves its exact whitespace, ignores unknown properties, and exposes a frozen object. Configuration is public and must never contain secrets or tokens. The tenant slug selects the configured tenant for future login orchestration; it is not proof of authorization. Static API prefixes remain separately defined in `api.config.ts`.

The current public file is copied into the production artifact. A future Docker Compose deployment may mount or generate a valid `config.json` per environment while reusing the same frontend image; that deployment mechanism is not implemented here.

## Development proxy

`proxy.conf.json` is automatically used by `ng serve` through the `serve.options.proxyConfig` setting. Angular CLI 21's Vite-based development server supports the JSON `pathRewrite` form.

| Browser request                        | Forwarded request                          |
| -------------------------------------- | ------------------------------------------ |
| `/api/auth-service/api/{backend-path}` | `http://localhost:8080/api/{backend-path}` |
| `/api/card-service/api/{backend-path}` | `http://localhost:8081/api/{backend-path}` |

Only the service-routing prefix is removed. This preserves a backend path that itself begins with `/api`. The proxy is development tooling, not a production routing or security boundary. Production deployments must route these relative prefixes through an API gateway, reverse proxy, or equivalent platform configuration.

An explicit rule for `/api/auth-service/.well-known/jwks.json` precedes the general Auth Service rule and forwards the request to `http://localhost:8080/.well-known/jwks.json`. This rule was added after the proxied JWKS request returned HTTP 404 while the direct backend request returned HTTP 200.

### Manual validation results

The following results were reported from manual local tests:

- `GET /api/auth-service/actuator/health/liveness` returned HTTP 200 with status `UP`.
- `GET /api/auth-service/v3/api-docs` returned the OpenAPI contract.
- After the explicit JWKS rule was added, `GET /api/auth-service/.well-known/jwks.json` returned HTTP 200 through the proxy with an RSA public key using RS256.

These checks validate the tested Auth Service routes through the development proxy; they do not validate authentication. The Card Service was not running, and its proxy integration validation was intentionally deferred to the integrated infrastructure stage.

## Decisions and limitations

- A typed constant is sufficient for the currently fixed service prefixes; runtime configuration is limited to the tenant slug.
- URLs and feature-specific HTTP calls are not created until their backend contract is available.
- Unit tests do not exercise the proxy targets or require backend services. The manual checks above cover only the listed routes.
