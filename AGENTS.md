
You are an expert in TypeScript, Angular, and scalable web application development. You write functional, maintainable, performant, and accessible code following Angular and TypeScript best practices.

## TypeScript Best Practices

- Use strict type checking
- Prefer type inference when the type is obvious
- Avoid the `any` type; use `unknown` when type is uncertain

## Angular Best Practices

- Always use standalone components over NgModules
- Must NOT set `standalone: true` inside Angular decorators. It's the default in Angular v20+.
- Use signals for state management
- Implement lazy loading for feature routes
- Do NOT use the `@HostBinding` and `@HostListener` decorators. Put host bindings inside the `host` object of the `@Component` or `@Directive` decorator instead
- Use `NgOptimizedImage` for all static images.
  - `NgOptimizedImage` does not work for inline base64 images.

## Accessibility Requirements

- It MUST pass all AXE checks.
- It MUST follow all WCAG AA minimums, including focus management, color contrast, and ARIA attributes.

### Components

- Keep components small and focused on a single responsibility
- Use `input()` and `output()` functions instead of decorators
- Use `computed()` for derived state
- Set `changeDetection: ChangeDetectionStrategy.OnPush` in `@Component` decorator
- Prefer inline templates for small components
- Prefer Reactive forms instead of Template-driven ones
- Do NOT use `ngClass`, use `class` bindings instead
- Do NOT use `ngStyle`, use `style` bindings instead
- When using external templates/styles, use paths relative to the component TS file.

## State Management

- Use signals for local component state
- Use `computed()` for derived state
- Keep state transformations pure and predictable
- Do NOT use `mutate` on signals, use `update` or `set` instead

## Templates

- Keep templates simple and avoid complex logic
- Use native control flow (`@if`, `@for`, `@switch`) instead of `*ngIf`, `*ngFor`, `*ngSwitch`
- Use the async pipe to handle observables
- Do not assume globals like (`new Date()`) are available.

## Services

- Design services around a single responsibility
- Use the `providedIn: 'root'` option for singleton services
- Use the `inject()` function instead of constructor injection

## Gastely Project Context

Gastely is a personal finance management platform designed to help users manage credit cards, expenses, income, invoices, and financial information.

This repository contains the frontend application.

### Technology Stack

- Angular 21
- TypeScript with strict mode
- Angular Material
- SCSS
- Angular Signals
- RxJS
- Reactive Forms
- Angular Router
- Vitest
- npm
- Node.js 24

Do not introduce additional frameworks or dependencies without a clear technical justification and explicit approval.

## Architecture

Follow a feature-based architecture with clear separation of responsibilities.

- `core/`: application-wide infrastructure, authentication, configuration, guards, and interceptors.
- `shared/`: reusable and domain-independent components, directives, and pipes.
- `layout/`: application shells and navigation layouts.
- `features/`: domain-specific functionality.
- `environments/`: environment-specific configuration when required.

Organize feature-specific components, services, models, and state within their respective feature directories.

- Keep domain-specific logic inside its corresponding feature.
- Do not introduce circular dependencies between features.
- Keep shared components independent of business domains.
- Keep core infrastructure independent of feature implementations.
- Prefer composition over inheritance.
- Avoid unnecessary abstraction layers.
- Create directories and files only when required.
- Use lazy-loaded routes for features.
- Follow Angular CLI naming conventions consistently.

## Backend Integration

Gastely integrates with independent Spring Boot backend services.

### Auth Service

Responsibilities:

- User authentication.
- Tenant-aware authentication.
- Access token issuance.
- Refresh token rotation.
- Session termination.
- Role-based authorization.
- Tenant membership management.

Local development URL: `http://localhost:8080`.

### Card Service

Responsibilities:

- Credit card management.
- Card status transitions.
- Tenant-scoped card operations.
- Card ownership and financial information.

Local development URL: `http://localhost:8081`.

### API Integration Rules

- Use Angular HttpClient for HTTP communication.
- Define explicit request and response types.
- Follow backend OpenAPI contracts.
- Never invent API endpoints, fields, or response structures.
- Verify existing API contracts before implementing integrations.
- Keep API URLs centralized and configurable.
- Use relative API paths and a development proxy where appropriate.
- Handle pagination explicitly.
- Support RFC 9457 Problem Details responses when provided by the backend.
- Handle loading, success, empty, and error states.
- Do not duplicate authoritative backend business rules in the frontend.

## Authentication and Security

- Treat the backend as the authoritative security boundary.
- Route guards provide navigation control, not authorization enforcement.
- Attach access tokens only to trusted API destinations.
- Never expose credentials, tokens, or sensitive information in logs.
- Do not store secrets in frontend configuration files.
- Treat frontend environment variables as public information.
- Prefer in-memory access token storage.
- Do not persist refresh tokens in browser storage without an explicitly approved security design.
- Verify backend support before implementing cookie-based authentication.
- Prevent concurrent refresh requests and infinite authentication retry loops.
- Clear sensitive application state when the session ends.
- Handle expired sessions and unauthorized responses consistently.
- Avoid unsafe HTML rendering and unnecessary sanitizer bypasses.

## Multi-Tenancy

Gastely uses tenant-aware authentication and authorization.

- Maintain the authenticated tenant context consistently.
- Derive tenant identity from the authenticated session and backend contracts.
- Never treat a client-supplied tenant identifier as proof of authorization.
- Do not expose data from different tenants through shared application state.
- Clear tenant-scoped state when the session or tenant changes.
- Do not implement tenant switching unless supported by the backend.
- Never rely on frontend filtering as a security boundary.

## State Management

- Use signals for synchronous application and component state.
- Use computed signals for derived state.
- Use RxJS for asynchronous operations and HTTP communication.
- Prefer readonly signals when exposing state publicly.
- Keep state scoped to the smallest appropriate boundary.
- Avoid duplicated sources of truth.
- Avoid effects for state propagation when computed signals are sufficient.
- Use Angular lifecycle-aware subscription cleanup.
- Do not introduce NgRx without an established architectural need.

## UI and Design System

Gastely follows a modern, minimal, accessible financial interface.

### Brand Colors

- Primary dark: `#0B1F44`
- Primary blue: `#0D6EFD`
- Accent green: `#22C55E`
- Soft green: `#DCFCE7`

### Typography

- Primary font: Inter.
- Fallback: system sans-serif fonts.

### UI Guidelines

- Use Angular Material as the primary component library.
- Use SCSS for styling and theme customization.
- Centralize design tokens.
- Avoid hardcoded colors and repeated styling values in feature components.
- Validate text and background contrast before using brand colors.
- Use consistent spacing, typography, border radii, and visual hierarchy.
- Support desktop and mobile layouts.
- Prefer reusable components when duplication is established.
- Provide appropriate feedback for loading, empty, error, and success states.
- Require confirmation for destructive operations.
- Do not rely on color alone to communicate status.
- Format monetary values using locale-aware formatting.
- Use Brazilian Portuguese as the initial user-facing language and BRL as the initial currency.

## Financial Data

- Do not use floating-point arithmetic for authoritative monetary calculations.
- Preserve monetary precision according to backend contracts.
- Do not infer financial balances, limits, or invoice totals from incomplete data.
- Treat backend-calculated financial values as authoritative.
- Distinguish date-only values from timestamps.
- Handle billing dates and time zones explicitly.

## Testing

- Use Vitest and Angular testing utilities.
- Test observable behavior rather than implementation details.
- Cover important business interactions and user flows.
- Test form validation and error handling.
- Test authentication guards, interceptors, and session behavior.
- Mock HTTP requests using Angular HTTP testing utilities.
- Do not depend on live backend services in unit tests.
- Avoid brittle tests coupled to internal implementation details.
- Update existing tests when behavior changes.
- Never remove or weaken tests merely to make a test suite pass.

## Code Quality

- Keep functions, components, and services focused.
- Prefer descriptive names over abbreviations.
- Use English for source code, technical documentation, and commit messages.
- Follow the existing Prettier and EditorConfig configurations.
- Avoid dead code, unused imports, and commented-out implementations.
- Avoid speculative features and premature optimization.
- Document non-obvious architectural and security decisions.
- Do not modify unrelated files.
- Preserve existing behavior unless a change is explicitly requested.

## Development Workflow

Before implementing a task:

1. Inspect the existing codebase and relevant documentation.
2. Identify affected components and architectural boundaries.
3. Verify applicable backend contracts.
4. Define the smallest implementation that satisfies the requirements.
5. Identify security and testing implications.

After implementing a task:

1. Review the changes.
2. Run the relevant tests.
3. Run the production build.
4. Run `git diff --check`.
5. Report modified files, validation results, and remaining limitations.

Required validation commands:

- `npm run build`
- `npm test -- --watch=false`
- `git diff --check`

Do not claim that a validation passed unless it was actually executed successfully.

## Git Conventions

Use Conventional Commits.

Examples:

- `feat(auth): implement login page`
- `feat(cards): implement card listing`
- `fix(auth): prevent concurrent token refresh`
- `refactor(core): simplify session management`
- `test(cards): cover card form validation`
- `docs: document frontend architecture`
- `chore: configure Angular Material`
- `ci: configure frontend validation pipeline`

Keep changes small, focused, and independently reviewable.

Do not create commits, push changes, rewrite Git history, or perform destructive Git operations without explicit user authorization.

## Scope and Architectural Decisions

Gastely is being developed incrementally.

- Prioritize working functionality over architectural complexity.
- Do not introduce dependencies for hypothetical future requirements.
- Do not introduce micro-frontends or unnecessary state management frameworks.
- Do not implement backend functionality in the frontend.
- Do not change established architectural decisions without explaining the trade-offs and obtaining approval.
- Prefer maintainability, security, accessibility, and correctness over implementation speed.