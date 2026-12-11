# Implementation and release plan

## Completed in feature branch

1. Audited repository feature matrix, roles, API/RPC boundaries and existing team invitation model.
2. Added the `site_manager` role through a forward-only migration, keeping it separate from the coordinator role.
3. Added an allowlisted public-content editor and an audited wedding updates model/API.
4. Added a public updates feed for wedding sites and a wedding team UI.
5. Added SQL/API regression cases and a comprehensive guide with responsive navigation, interactive local-only examples and onboarding links.

## Before release

1. Run formatting/static checks and tests in a clean checkout of this branch.
2. Resolve baseline CI failures, then rerun all jobs and inspect full logs.
3. Provision isolated Supabase preview; apply migration and run SQL tests. Do not use production to validate.
4. Exercise invitation acceptance, role separation, public feed visibility, owner edit, unpublish, revocation and old weddings with no updates.
5. Review mobile/desktop rendering and keyboard/screen-reader behavior.
6. Approve migration and deployment separately. Production is not deployed by this work.

## Rollback outline

Revert the application commit first only if the application release causes a problem. Do not blindly drop the schema migration after it has accepted production data. A database rollback must preserve or export wedding updates and audit history, and should be planned against the actual migration state. The SQL migration is additive and does not alter existing wedding or payment records.
