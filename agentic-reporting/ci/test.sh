#!/bin/bash
# The tests that need no running service, one part at a time: ci/test.sh ci|data|field|engine|access|share|writer|export|app
# Used by the workflow and by people. What it leaves out, and why: ci/README.md.
set -euo pipefail
cd "$(dirname "$0")/.."

python_in() {            # a folder's own Python with exactly its requirements
  [ -x "$1/.venv/bin/python" ] || python3.12 -m venv "$1/.venv"
  "$1/.venv/bin/python" -m pip install --quiet --disable-pip-version-check -r "$1/requirements.txt"
}

case "${1:-}" in
ci)
  npm ci --prefix ci                            # the test of the lint rules runs the linter
  node --test ci/test/*.test.mjs ;;
data)
  npm ci --prefix platform/access               # the tests of the figures use its DuckDB, and the check of what partners see reads the access policy with it
  node --test app/catalogue/anomalies.test.mjs app/catalogue/place-state.test.mjs app/catalogue/compare-years.test.mjs \
    app/catalogue/not-for-partners.test.mjs app/catalogue/lib.test.mjs app/catalogue/treatments.test.mjs app/catalogue/figures.test.mjs app/catalogue/calls-report.test.mjs app/scripts/make-visibility.test.mjs app/test/*.test.mjs platform/reconcile/test/reconcile.test.mjs platform/superset-dashboards/test/partner-text.test.mjs platform/warehouse/test/reporting.test.mjs platform/warehouse/test/calls.test.mjs
  node platform/reconcile/small.mjs ;;            # names and formulas agree with the pack; accepted differences end on a date
field)
  node --test platform/field/test/*.test.mjs ;;
engine)
  npm ci --prefix platform/access               # the engine reads the access policy with it
  npm ci --prefix platform/identity/lib/node
  npm ci --prefix platform/engine
  npm ci --prefix platform/call
  node --test platform/feedback/test/feedback.test.mjs platform/chat-log/test/chat-log.test.mjs
  (cd platform/call && npm test)                # the call page, against an engine of its own and a stand-in for the voice
  cd platform/engine
  node --test --test-concurrency=1 "core/test/*.test.mjs" "gate/test/*.test.mjs" "agents/test/*.test.mjs" "ui/test/*.test.mjs" ;;
access)
  npm ci --prefix platform/access
  npm ci --prefix platform/storage              # the test of the stored files' safe copy uses its S3 package
  npm ci --prefix platform/identity/lib/node
  node --test platform/access/test/*.test.mjs platform/door/test/tools.test.mjs platform/storage/test/opened.test.mjs platform/storage/test/reach.test.mjs platform/storage/test/decide.test.mjs platform/storage/test/server.test.mjs platform/warehouse/test/load.test.mjs platform/warehouse/test/refresh.test.mjs platform/warehouse/test/safe.test.mjs platform/warehouse/test/setup.test.mjs platform/storage/test/safe.test.mjs platform/warehouse/test/sql-rules.test.mjs platform/storage/test/tasks-rules.test.mjs platform/identity/lib/node/test/verify.test.mjs
  python_in platform/identity/lib/python
  (cd platform/identity/lib/python/test && ../.venv/bin/python -m unittest test_identity.Tokens) ;;
share)
  npm ci --prefix platform/access                # the share service reads the access policy with it
  npm ci --prefix platform/identity/lib/node
  npm ci --prefix services/share
  npm test --prefix services/share ;;
writer)
  node --test ui/shared/claims/test/claims.test.mjs ui/shared/claims/test/swaps.test.mjs
  python_in platform/writer
  (cd platform/writer && .venv/bin/python -m unittest tests.test_writer tests.test_treatments tests.test_one_source tests.test_second_checker tests.test_who_asks) ;;
export)
  python_in services/export
  cd services/export
  # Nothing answers on this address, on purpose: a test that needs the data service must not pass by accident.
  export EXPORT_LENS=http://127.0.0.1:9 EXPORT_URL=http://127.0.0.1:9
  T=tests.test_export
  .venv/bin/python -m unittest $T.Answer.test_colours_are_the_apps $T.Answer.test_places_with_no_records_come_first \
    $T.BuiltAndEmpty.test_catalogue_report_keeps_its_summary_on_top $T.DateRanges.test_the_rules_are_the_shared_ones $T.PartnerSource \
    $T.PartnerWords.test_titles $T.PartnersOwnShare.test_the_rule $T.Safety.test_limits_come_from_the_data \
    $T.SignIn.test_who_opened_what_is_noted_as_a_claim_until_accepted $T.SignIn.test_without_the_made_up_headers \
    $T.SmallNumbers.test_every_answer_stays_possible $T.SmallNumbers.test_words_match_the_share_service $T.Supplied.test_random_lists_survive_a_known_total \
    $T.CodeNames $T.DateRanges.test_hours_that_were_taken_out_are_not_midnight $T.FromADashboard.test_the_line $T.FromADashboard.test_same_words_as_the_page $T.Safety.test_a_stop_while_drawing_leaves_nothing \
    $T.WholeNumbers.test_pdf $T.WholeNumbers.test_word $T.WholeNumbers.test_the_writers_word_tables $T.WholeNumbers.test_the_check_sees_a_broken_number tests.test_rules tests.test_settings tests.test_last_data tests.test_figure_notes tests.test_shares tests.test_label tests.test_nothing tests.test_onevalue.Pairing tests.test_axis tests.test_layout tests.test_look_first tests.test_left_out tests.test_cycles.Which tests.test_sentences.OneWording ;;
app)
  npm ci --prefix ui/app
  npm ci --prefix platform/identity/lib/node     # the app's server checks sign-ins with it
  npm ci --prefix platform/access                # the setup page reads the data pack with its yaml package
  [ -e platform/identity/state/clients/app.json ] || python3.12 platform/identity/identity render      # the server doesn't start without its own key
  npm run build --prefix ui/app                 # checks the types first
  node --test ui/app/test/*.test.mjs
  node ui/app/src/superset/test/logic.mjs
  node ui/app/test/redirects.mjs
  node ui/app/test/fill.mjs
  node ui/shared/check-contrast.mjs
  git diff --exit-code -- ui/shared/tokens.json ;;        # the colours for files must match the ones for the screen
*)
  sed -n 2,3p "$0"; exit 2 ;;
esac
