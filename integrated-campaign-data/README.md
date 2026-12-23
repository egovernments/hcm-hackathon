# Integrated campaign data and demo videos

Three campaigns from the hackathon database (Polio, Bednet, SMC), merged into one integrated campaign.
All campaign data is synthetic and the families in the videos are made up.

| Path | What it is |
|---|---|
| `integrated-visit-demo.mp4` | Part 1: one visit for two campaigns, in the field app's own screens |
| `integrated-visit-demo-part2.mp4` | Part 2: project-factory merges three campaigns, and the app runs on the result |
| `part2/sources.json` | The three campaigns and the Bednet project type, as input |
| `part2/merge.mjs` | Runs project-factory's own merge on `sources.json` |
| `part2/merged.json` | The result. Generated: do not edit, run `merge.mjs` |
| `part2/merged_output_test.dart` | Checks that the field app can use every list in `merged.json` |
| `lists/`, `converted_lists_test.dart` | The two-campaign lists used in part 1, converted once from the same campaigns; `part2/merge.mjs` replaced that step |
| `record.sh`, `part2/record.sh` | Record the videos again; each says what it needs |

The Dart files run inside the field app's `test/integrated_campaign/` folder. CI copies them there
(`.github/workflows/integrated-campaign.yml`), and also fails when `merged.json` no longer matches
what project-factory produces.

How the merge works: `health-campaign-services/health-services/project-factory/INTEGRATED_CAMPAIGNS.md`.

## Run the checks

```bash
# project-factory, from health-campaign-services/health-services/project-factory
yarn install && yarn lint && yarn build && yarn test

# the merge, from the repository root; merged.json must not change
npm ci --prefix integrated-campaign-app
NODE_PATH=$PWD/integrated-campaign-app/node_modules node integrated-campaign-data/part2/merge.mjs
git diff --exit-code integrated-campaign-data/part2/merged.json
```

The field app needs Flutter 3.22.2; the `field-app` job of the workflow shows the steps.

Not tried yet: a real DIGIT server, and the field app on a phone.
