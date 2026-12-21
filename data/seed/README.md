# Seed data

## `open-jobs-data-companies.json`

- **Source:** [ConorsCode/open-jobs-data](https://github.com/ConorsCode/open-jobs-data), file `companies.json`, commit `ac6ffba40b414479c257d7fcd0b76a014d07ea58` (fetched 2026-12-21).
- **License:** MIT, copyright (c) 2026 open-jobs-data contributors. Full text in [`open-jobs-data.LICENSE`](open-jobs-data.LICENSE). MIT permits copying and redistribution as long as the notice is kept, so the file is vendored unchanged.
- **Contents:** 378 `{ name, platform, slug }` rows. `npm run seed` loads the Greenhouse, Lever and Ashby rows (263 / 11 / 71); other platforms (Workday, SmartRecruiters, …) are skipped. Only Greenhouse boards are synced until the Lever and Ashby clients land.

## Not used (yet)

- **LastRound AI ATS directory** (datahub.io): license not verified, so it is not vendored.
