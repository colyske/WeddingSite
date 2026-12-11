# Regression and verification report
**Branch:** `codex/wedding-managers-updates-guide`  
**Production:** Not deployed  
**Database:** Migration not applied

## Checks observed
- GitHub Actions workflow `WeddingSite checks` ran for feature commit `38db6cd0d130340ec187b54006787487c4782c70`. Both `verify` and `migrations` failed.
- Baseline `main` commit `139b0b2b9311b0e6a4dafbaa3217c803631c3b68` also failed the same two jobs. The GitHub connector could list job status but could not return the underlying logs, so root cause is unknown.
- The configured `npm run check` script does not include `guide.js`; the website manager/update routes are included. A direct local `node --check` attempt could not launch because the sandbox runner rejected the packaged PowerShell executable before the command ran.
- Supabase database branching is unavailable under the connected project plan. The migration has not been applied to production or a preview database, and SQL integration tests have not run against Postgres.

## Not verified
No browser screenshot comparison, end-to-end authenticated manager invitation, public update rendering against a database, invitation revocation, accessibility audit, or production behavior is claimed as verified. These remain release gates.