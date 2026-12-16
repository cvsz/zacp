# GitHub Repository Administration Gate

Repository files alone cannot enforce GitHub branch protection or repository-level security settings. This gate must be applied through a GitHub identity with **Administration** permission.

## Automated Operator Path

The repository includes an idempotent helper:

```bash
python3 scripts/github_admin.py
```

The default invocation is dry-run only.

Apply and immediately verify:

```bash
python3 scripts/github_admin.py --apply
```

Verify without mutation:

```bash
python3 scripts/github_admin.py --verify
```

### Requirements

- GitHub CLI (`gh`)
- `gh auth login`
- Repository Administration permission

## Enforced Policy

The helper configures `main` to require:

- Pull requests before merge
- At least one approving review
- Stale-review dismissal
- CODEOWNERS approval
- Approval after the latest push
- Conversation resolution
- Strict/up-to-date required status checks
- `repository-baseline`
- `Analyze GitHub Actions`
- `dependency-review`
- Administrator enforcement
- No force pushes
- No branch deletion

It also enables or verifies:

- Dependabot vulnerability alerts
- Automated security fixes
- Private vulnerability reporting
- Secret scanning
- Secret scanning push protection
- Read-only default Actions `GITHUB_TOKEN` permission
- Actions cannot approve pull requests

## Evidence Rule

A successful script run is operational evidence only when the final verification step reads the effective settings back from GitHub and exits successfully.

Do not close the production-readiness gate from the presence of this script alone.

If GitHub does not expose a requested security feature for the repository plan or ownership model, classify that control according to [ZEAZ-INTRODUCTION](../../reference/zeaz-introduction) rather than silently treating it as enabled.