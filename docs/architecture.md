# Gastely Web Architecture

## Implemented foundation

The application provides configuration, HTTP infrastructure, authentication transport and orchestration in `core/`. A lazy-loaded login page lives in `features/auth/`, and a minimal authenticated home lives in `features/home/`. Card functionality and a full application layout are not implemented. Authentication guards are registered on the corresponding routes.

```
src/app/
├── core/                  # configuration and authentication infrastructure
├── features/
│   ├── auth/              # login page
│   └── home/              # authenticated landing page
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

The prefixes are intentionally relative. Future domain services should import this configuration and append only backend paths confirmed by the relevant OpenAPI contract. There is no generic HTTP wrapper or persistent token storage.

## HTTP Authentication Policy

`REQUIRES_AUTH` is an Angular `HttpContextToken<boolean>` with a default value of `false`. It is the explicit opt-in marker consumed by the registered access token interceptor.

`isTrustedApiUrl()` accepts only root-relative URLs under the configured Card Service prefix, including the prefix itself, with exact path-segment boundaries. It excludes the entire Auth Service prefix, including login, refresh, logout and JWKS. Logout continues to send its Bearer header explicitly. Adding protected Auth Service endpoints to the policy requires a separate decision based on their actual contracts.

The policy rejects absolute and protocol-relative URLs, fragments, whitespace, controls, backslashes, non-ASCII characters, repeated separators, dot segments and percent-encoded paths. Query strings may contain valid percent encoding, but malformed escapes and characters outside the permitted URL query syntax are rejected. These conservative restrictions deliberately reject some otherwise valid URLs, such as encoded path parameters or fragments. They avoid ambiguity from browser and proxy normalization; they do not parse or modify a request URL.

For example, a future Card API service could mark a request to a **contract-verified** path as follows (the example does not define an endpoint):

```ts
const context = new HttpContext().set(REQUIRES_AUTH, true);
return this.http.get<CardResponse>(verifiedCardServiceUrl, { context });
```

`accessTokenInterceptor` is registered once through `provideHttpClient(withInterceptors(...))`. Unmarked requests pass unchanged without reading the session or checking the destination. For marked requests it validates `urlWithParams`, rejects untrusted URLs and existing Authorization headers, then reads the current access token and checks `isAccessTokenUsable(Date.now())` before cloning the request with a Bearer header. Local errors identify untrusted destinations, header conflicts, missing sessions and unusable tokens without inventing HTTP statuses or clearing the session. The local expiry is an estimate and does not replace backend validation. The refresh interceptor handles eligible 401 responses as described below. Unmarked login and refresh remain unchanged, and logout keeps its explicit Bearer header. Runtime configuration uses `HttpBackend` and bypasses interceptors.

The frontend transport policy is not backend authorization and cannot prevent manually supplied Authorization headers on unmarked requests. Production routing must preserve the intended service boundary; redirect behavior and deployed proxy normalization need separate assessment. The effective order is **Token Refresh Interceptor → Access Token Interceptor → HTTP Backend**.

### Preventive refresh

For a marked request, the refresh interceptor validates the complete destination and rejects an existing Authorization header before considering refresh. It captures the local session identity on execution. A usable token is forwarded immediately only when no refresh for the current session is active. Otherwise it joins `AuthService.refresh()`, reusing its existing single-flight operation and timeout. After refresh, it checks that the captured identity is still current and that the new access token is usable before forwarding the original request to the access token interceptor. The latter remains responsible for adding Bearer. This applies to any protected HTTP method before its first send.

Refresh failures propagate unchanged. A changed identity or unusable refreshed token is rejected locally; a response with `expiresIn` zero does not trigger another refresh. Before either the first send or a reactive replay, the interceptor joins at most one additional refresh that became active reentrantly. If another refresh is active after that bounded wait, it fails locally with `refresh-in-progress`; it does not start a refresh, poll or wait indefinitely. Each joined refresh retains the existing 15-second timeout. If a consumer cancels while waiting, its protected request is not sent, while the shared refresh continues under the existing `AuthService` policy. No periodic refresh or general retry is implemented. Angular HTTP tests use mocks and do not validate authentication against a live backend.

### Reactive recovery and controlled replay

For an explicitly marked, trusted GET or HEAD without an existing Authorization header, an HTTP 401 from the first protected send may trigger one recovery and at most one replay. The session identity belongs to the individual execution; the revision is captured immediately before the first send, after any preventive refresh. GET and HEAD are eligible based on their expected HTTP semantics: the backend must respect those semantics, and replay is not universally safe. Writing methods are never replayed.

If the original identity is already stale when the 401 arrives, the original HTTP error is propagated. Otherwise, an active refresh is joined. If a delayed 401 arrives after a successful renewal and the current revision differs with a usable token, the current token is used without another refresh. With the same revision or an unusable updated token, one reactive refresh is attempted. Identity and token usability are checked again before the original request passes through the access token interceptor for replay.

Only the first protected send is observed for reactive recovery. Errors from preventive refresh, reactive refresh and replay are not recursively recovered. A second 401 is propagated unchanged and does not itself clear the session; the interceptor never clears it directly. Refresh errors retain the AuthService cleanup policy and original error. Cancelling a waiting consumer prevents its replay but does not stop a shared refresh already started. There is no periodic refresh, general retry or write replay. Token revocation and validity remain authoritative at the backend; redirect behavior and proxy routing remain deployment concerns. Tests use HTTP mocks and do not validate real backend integration.

## Authentication API transport

`AuthApiService` provides typed HTTP operations for login, refresh and logout. Logout explicitly sends the supplied access token as a Bearer credential; login and refresh do not add authorization headers. The service does not manage sessions, persist tokens, retry requests or handle errors on behalf of callers. Refresh token rotation is performed by the backend.

The updated Auth Service OpenAPI contract declares all four `AuthResponse` properties required: `accessToken`, `refreshToken`, `tokenType` (`Bearer`), and `expiresIn` (the configured access token lifetime in seconds). Login and refresh return HTTP 200; logout returns HTTP 204 without a body. Refresh tokens are sent in the request body, and the backend rotates them.

Documented errors use `application/problem+json`, including a stable `code` and optional `fieldErrors`. The transport propagates the original HTTP error, including status, body and headers such as `Retry-After`, `X-Request-Id`, and, when supplied, `WWW-Authenticate`. It does not interpret these values. TypeScript types alone do not validate network responses.

Angular HTTP testing utilities verify requests, responses and error propagation using mocks; these are not real backend integration tests. The updated OpenAPI file was compared with the local Auth Service source; the running service was not reachable during this verification.

## Session management

`SessionStore` keeps a single immutable session in a private Angular signal, entirely in memory. It atomically replaces the access and refresh token pair and the estimated access token expiration, exposes local session presence and the access token through computed signals, and makes the refresh token available only through an infrastructure-oriented method. Clearing the store discards the entire local session. Reloading the page loses the session; in-memory storage does not protect tokens from malicious scripts running in the application origin.

Before a session is established or replaced, a pure function validates the unknown response, checks safe integer arithmetic and builds a frozen internal model. Invalid input leaves the store state unchanged during validation. The implemented authentication orchestration conditionally clears the originating session after an invalid refresh response, since the backend may already have rotated the refresh token.

Expiration is estimated as the request start time in Unix milliseconds plus `expiresIn` seconds, reducing overestimation from network latency. Zero is accepted and makes the access token immediately unusable by the explicit time query. This is an estimate, not the JWT `exp` claim or a guarantee of server-side validity; clock changes and network timing can affect it. Session presence does not imply that the access token is usable or that the refresh token is valid. No periodic refresh timers are implemented.

The session contains no tenant configuration or decoded claims. The configured tenant slug remains in runtime configuration. The implemented authentication orchestration captures request start time, coordinates single-flight refresh and prevents stale authentication responses from restoring cleared or replaced sessions. UI and feature-level handling of expired sessions and stale business responses remain future decisions.

The private signal atomically holds the session, `SessionRevision` and `SessionIdentity`. The revision is an opaque symbol for a particular state version: establishment, successful renewal and every clear, including repeated clears, create a new revision. A separate opaque session identity represents one local authenticated lifecycle. It is absent initially and after clear or logout, created for each establishment, and preserved when the existing session is renewed. Even identical tokens established after logout receive a different identity.

`establishIfCurrent()` creates a new lifecycle when its revision is current; `renewIfCurrent()` requires both a current revision and an existing session, and preserves that lifecycle. Both check the revision before and after response validation so reentrant changes or stale responses cannot replace a later state. Invalid responses do not alter state. Unconditional `establish()` also avoids overwriting a state changed during validation. Conditional clear only affects the current revision.

The HTTP authentication interceptors use the local identity to coordinate requests across token renewal while distinguishing a later login; the identity alone does not guarantee safe replay. The identity exists only in memory, is never sent to the backend, does not represent server-authenticated identity and is not an authorization mechanism. The store itself does not coordinate HTTP concurrency.

## Authentication guards

`authGuard` and `guestGuard` read the public `AuthService.hasSession` signal at navigation time. `authGuard` permits a local session and otherwise redirects to `/login`, preserving the requested URL and query parameters in `returnUrl`. `guestGuard` permits access without a session and otherwise redirects to `/app`; it does not consume `returnUrl`. Both return router decisions without initiating authentication operations or HTTP requests.

Local session presence does not establish access token usability or server-side validity. An expired access token does not prevent navigation; preventive refresh for eligible HTTP requests is delegated to the interceptors. Guards do not continuously monitor the session or redirect an already open page when it ends. Angular does not rerun `CanActivate` by default for a navigation that only changes query parameters on the same route. They control navigation and are not a security boundary: the backend remains responsible for authorization.

The real routes redirect `/` to `/app`, protect `/app` with `authGuard`, and restrict `/login` with `guestGuard`. Unknown paths redirect to `/app`. The protected home is minimal; a full layout and logout UI remain future work. Router integration tests exercise the real route configuration with mocked authentication.

## Login page

The lazy-loaded `/login` page validates email and password locally and passes the unchanged credentials to `AuthService`. The service supplies the configured tenant and owns session management; the UI never handles tokens. The form prevents duplicate submissions, disables credential editing during the operation and shows accessible pending and contextual error states without exposing backend details. Subscriptions are cancelled when the page is destroyed.

After successful authentication, the page validates the untrusted `returnUrl` before navigating with history replacement. The navigation policy accepts only root-relative `/app` paths with exact segment boundaries and simple unencoded path segments, preserving well-formed query parameters. It rejects fragments, matrix parameters, auxiliary outlets, traversal, encoded paths and external URLs. Unknown paths are redirected to `/app` by the router; Angular preserves their query parameters. This client-side policy is not backend authorization. Actual login integration tests use mocked authentication; they do not verify a live backend or production routing.

The login component CSS exceeds the 4 kB warning budget (5.51 kB in the current production build). Its illustration, responsive layouts and authentication state styles are page-specific; they remain local instead of moving to global styles or increasing the budget. Further visual simplification can be assessed with browser review.

## Authentication orchestration

`AuthService` coordinates login using `AuthApiService`, `SessionStore`, and runtime configuration. Callers provide only `LoginCredentials` (email and password); the configured tenant slug is added to the HTTP `LoginRequest`. The service exposes local session presence and a read-only login-in-progress signal, not authentication tokens.

Login is lazy: each subscription independently checks for an existing session or active login, captures the session revision and request start time, and initiates an HTTP request. A concurrent login or an existing session is rejected with a local `LoginError`. A response whose revision is no longer current is rejected as `stale-login`; it cannot restore or overwrite a changed session. Successful responses are validated and committed by the store, while HTTP and validation errors are propagated unchanged.

Login has a 15-second timeout and no retry. Unsubscribing cancels the local subscription and releases the in-progress state. Timeout or cancellation does not guarantee that the backend stopped processing the request or issuing tokens. Multiple subscriptions to the same login observable are independent attempts; overlapping subscriptions are rejected, and a later subscription checks the then-current session and operation state.

Refresh is explicit and lazy: calling `refresh()` alone does not read session data or initiate HTTP. On first subscription, each returned observable binds to the active refresh for the current session revision, or starts one. Concurrent calls share a single operation and session update. Once bound, the same observable replays its terminal success or error without starting another HTTP request; a new call after completion may start a new operation using the latest token. The shared operation continues after all subscribers unsubscribe, up to a single 15-second timeout. No automatic retry is performed.

`isRefreshing` indicates an active operation associated with the current session revision. A response from an older revision cannot replace a newer session; a failed operation clears only its originating revision. All refresh failures, including timeouts, network errors, rate limiting and invalid responses, conservatively clear the originating session because the backend may have rotated the refresh token even if no usable response arrived. A successful refresh can return `expiresIn` zero, so rotation success does not guarantee an access token is temporally usable. The store's expiration is only an estimate.

`logout()` returns a lazy, shared `Observable<LogoutResult>` and exposes a read-only `isLoggingOut` signal. On subscription it immediately clears local session state and invalidates pending login responses. Concurrent logout calls share the operation; the same bound observable replays its terminal result. Once started, coordination continues even if all consumers unsubscribe. New login and refresh operations are rejected while logout is active.

With an active refresh for the session being closed, logout waits for that operation without cancelling it. A valid rotated pair is handed directly and temporarily to remote revocation, never restored in the store or placed in terminal replay buffers. Public refresh consumers receive `stale-refresh`, not session-renewal success. A failed, timed-out or invalid refresh leaves remote revocation unconfirmed and the previous refresh token is not reused. Without an active refresh, the captured pair is used for remote revocation even if the locally estimated access token expiry has passed. No additional refresh or retry is attempted.

`LogoutResult.serverRevocation` is `confirmed` only when the logout endpoint succeeds, `not-attempted` when no session or pending login exists, or `unconfirmed` with the original failure cause. A pending login with no available token pair produces `unconfirmed` with an identifiable local cause: cancelling observation cannot guarantee the backend did not issue tokens. Login remains in progress until its own completion, cancellation or timeout, and a stale response cannot restore the cleared session. Each remote logout request has a 15-second timeout; logout waiting on refresh can also take the remaining refresh timeout. A confirmed endpoint response does not guarantee global invalidation in downstream services. Periodic refresh is not implemented.

## Runtime configuration

The public `config.json` contains only `tenantSlug`, initially `gastely`. It is loaded once during application initialization by `RuntimeConfigService`, using a relative URL resolved against the document base URL. The Angular initializer waits for loading and validation before bootstrap completes. A five-second timeout, HTTP/network failures, invalid JSON or an invalid shape reject initialization without a fallback; the bootstrap error handler displays a generic accessible message.

The service uses `HttpBackend` directly so authentication interceptors cannot block configuration loading. It requests cache revalidation using `Cache-Control: no-cache`; deployment infrastructure must enforce an appropriate response cache policy, including for proxies and service workers. Configuration changes apply after a new application initialization and do not require rebuilding the bundle.

Validation requires a non-blank string, preserves its exact whitespace, ignores unknown properties, and exposes a frozen object. Configuration is public and must never contain secrets or tokens. The tenant slug selects the configured tenant for the implemented login orchestration; it is not proof of authorization. Static API prefixes remain separately defined in `api.config.ts`.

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
