# Getting Started

## Prerequisites

- Git
- Python 3.10+
- GitHub CLI (`gh`) for repository administration
- Docker (optional, for container validation)

## 1. Create Repository from Template

Use GitHub's **Use this template** button to create a new repository with independent history.

## 2. Initialize Project Identity

Preview the bootstrap changes:

```bash
python3 scripts/bootstrap.py \
  --name my-service \
  --owner my-org \
  --codeowner my-org/maintainers \
  --description 'Describe the product'
```

Apply the changes:

```bash
python3 scripts/bootstrap.py \
  --name my-service \
  --owner my-org \
  --codeowner my-org/maintainers \
  --description 'Describe the product' \
  --apply
```

Review the generated identity marker:

```bash
cat .ztemplate-initialized.json
```

## 3. Validate Inherited Baseline

```bash
make validate-template
```

This validates:
- Repository structure
- Local Markdown links
- Python/shell/YAML syntax
- Secret scanning

## 4. Configure Repository Administration

Preview protection settings:

```bash
make protect
```

Apply with authenticated admin identity:

```bash
gh variable set INDEPENDENT_REVIEWER --repo my-org/my-service --body reviewer-login
make protect APPLY=1
```

Verify effective settings:

```bash
python3 scripts/github_admin.py --repo my-org/my-service --verify
```

## 5. Make Project-Specific Decisions

- Choose language/runtime/framework/package manager
- Review licensing and attribution
- Replace placeholder Dockerfile and Makefile application targets
- Set real maintainers/CODEOWNERS
- Replace generic security support policy in SECURITY.md
- Define authentication/authorization and data-retention requirements
- Define secrets, environments, release policy, and deployment protections
- Add stack-specific CI/security checks
- Choose backup/recovery/rollback requirements
- Define observability and incident ownership

See [Project Profiles](../profiles) and [Implementation Checklist](../reference/implementation-checklist).

## 6. Development Baseline

```bash
cp .env.example .env
# Edit .env with local-only, non-secret settings
```

Add real code, tests, build tooling, security checks, and deterministic dependency installation.

## 7. Operations and Release Evidence

Complete:
- [Architecture](../architecture)
- [Development](../development)
- [Release](../release)
- [Implementation Checklist](../reference/implementation-checklist)

For production applications, establish evidence for:
- Deployment verification
- Authenticated health/readiness checks
- Structured logs/metrics/traces
- Alert routing
- Backup and isolated restore
- Rollback to known-good build
- RPO/RTO
- Load/capacity validation
- Security response contacts
- Incident/runbook procedures

> **Note:** Green repository CI is not proof of application production readiness.