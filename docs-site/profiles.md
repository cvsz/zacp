# Project Profiles

Profiles are adoption guides, not production-ready starter applications. Every generated project must replace placeholders and verify its own runtime/security/operations.

## Common Baseline for Every Profile

- Initialize identity with `scripts/bootstrap.py`
- Run `make validate-template`
- Configure real CODEOWNERS/security contacts
- Apply and verify GitHub administration controls
- Customize CI/security checks for the real stack
- Replace placeholder Dockerfile/Makefile application targets
- Complete architecture/development/release documentation
- Establish rollback and recovery evidence appropriate to the system

## Service / API

Add:

- Runtime/package-manager pinning
- Unit/integration/API contract tests
- Authentication/authorization tests
- Database/migration handling
- Container/build validation
- Health/readiness endpoints
- Deployment/rollback strategy
- Logs/metrics/traces and alerting
- Backup/restore if stateful

## Web Application

Add:

- Frontend build/lint/typecheck/test
- Browser/E2E coverage for critical paths
- Accessibility checks where applicable
- Security headers/session/CSRF controls
- Asset/build provenance as appropriate
- Real backend/API integration verification
- Deployment/rollback and monitoring

## Library / SDK

Add:

- Supported runtime matrix
- API/compatibility tests
- Packaging validation
- Release provenance/signing if required
- Versioning/deprecation policy

## Monorepo

Add:

- Workspace-aware change detection
- Package/app ownership boundaries
- Dependency graph validation
- Consistent release/version policy
- Scoped CI without hiding required cross-package integration tests

## Infrastructure / Platform

Add:

- IaC formatting/validation/plan checks
- Explicit state/ownership boundaries
- Least-privilege deployment credentials
- Change approval/environment protection
- Rollback/failover/recovery procedures
- Drift detection and observability

## Choose the Smallest Profile

Choose the smallest profile that matches the product. Do not add modules merely for checklist completeness.