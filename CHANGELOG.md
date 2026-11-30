# Changelog

All notable changes to the Nokaru Android app are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-11-30

### Added

- Two-pane gym day on the inner screen (#148)
- Gym day accordion with a compact rest bar (#143)
- Email send hooks and template variables (#128)
- Nokaru admin menu and sign-ups page (N2) (#135)
- Redesigned transactional email templates (#119)
- Opt-in evening and monday reminders (#114)
- Progress chart, milestone staircase and goal date (#108)
- Settings screen for Claude access (#126)
- Notices and app-config endpoints (#137)
- StepsChangedWeekOf, the week the steps target last changed (#111)
- Ask to update when the server needs a newer app (#124)
- Nokaru admin plugin with audited sign-up approval (N1) (#132)
- Compact gym set rows and setup behind a tap (#130)
- Change-email approval email and two-factor notices (P4-3) (#109)
- Server notices as in-app banners (#122)
- Android app shortcuts (#118)
- Connector for Claude with OAuth, read tools and consent (#60)
- History of past days with backfill (#106)
- Steps target at check-in, calorie clamp and health copy (#104)
- One live row per owner per day-off date, weight id, week (#84)
- List and sign out sessions from Settings (P4-2) (#107)
- Partial profile updates via PATCH /api/me/profile (#110)
- Two-factor policy, email-code block, account limits (#105)
- Offer more steps only when the ramp holds (A33) (#103)
- Mark a day off from today (#101)
- Offline profile patch for check-in offers (#95)
- Optional IANA timeZone on daily steps (#90)

### Fixed

- Keep the gym list still when a rest starts or ends (#158)
- Check-in and health at large font and TalkBack (#155)
- No sign-up through emailed sign-in codes (#154)
- Progress at TalkBack: header and field error (#152)
- Licences and about at large font and TalkBack (#147)
- Setup and sign-in at large font and TalkBack (#149)
- History at large font and TalkBack (#146)
- Meal at large font and TalkBack (#144)
- Today at large font and TalkBack (#145)
- Clear reminders on every sign-out (#150)
- Shared controls at large font and TalkBack (#141)
- Allow subjects that start with an acronym (#99)
- Offer only totp at sign-in; fix background fetch wording (#138)
- No steps card claim for a change that wasn't applied (#139)
- Limit email sends per target address (#116)
- Darker app shortcut icons (#133)
- Refuse emailed two-factor codes (#125)
- Release-apk env-file guard checks files exist (#115)
- Stop storing session IPs; purge expired sessions (#102)

[1.2.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.1.0...v1.2.0
