# Website manager and wedding updates

## Current implementation on this branch

The owner invites a person through Wedding team using the new **Wedding Website Manager** role and the email that person uses to sign in. The invitation flow reuses the existing email-bound, expiring, single-use team invitation pattern. The owner copies and shares the invitation link; the platform does not email it automatically.

The manager uses their own account. They can edit only selected public copy fields: welcome story, cover image URL, guest instructions, public location, attire notes and travel information. They can create or edit update drafts, publish, unpublish and pin posts, and select one of the supported internal action destinations.

The manager is not a committee coordinator. They cannot edit wedding currency, payout details, payment configuration, wedding ownership, guest or RSVP records, bid amounts, private committee notes or team permissions. Brand Ambassadors do not get access automatically.

## Public updates

Only updates on published weddings with `status = published` are returned by the public feed RPC. The feed renders escaped text, date, pinned state and an allowlisted action link. Existing weddings with no updates return an empty state and keep rendering as before.

Supported categories: announcement, fundraising, schedule, reminder, thank-you and other. Supported actions: none, fund, registry, songs, sponsors, VIP, RSVP and details.

## Operational prerequisites and limits

- Apply `20261211112305_wedding_updates_and_site_manager.sql` to a preview/staging database and run `tests/db/wedding-team.sql` before production.
- The migration is not applied to any live database.
- Invitation delivery remains copy/share by the owner.
- Updates are manual. Image uploads, scheduling and notifications are future work.
- Review invitation, update and revocation audit entries through authorized operational procedures.
