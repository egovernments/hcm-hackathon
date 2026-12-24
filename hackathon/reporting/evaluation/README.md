# Test questions and usage figures

## Score the chat

`questions.json` holds 24 questions a supervisor might ask, each with the reply we expect. `score.py` asks them of a running stack and prints the share of right replies for each kind of user.

```
python3 evaluation/score.py --times 3 ~/.config/hcm-report/local.env
```

- It takes the same settings files as [`compose/check_e2e.py`](../compose/README.md#test): `top` is the first profile, `area` is `E2E_AREA_*`, a user limited to one district.
- The stack needs `ANTHROPIC_API_KEY`. Each question is at least one model call, so three passes cost at least 75.
- Replies vary between passes. Give the lowest and highest score, not the best one.
- Names of areas come from the campaign at run time. The output holds question ids only.

A reply is right when it has every expected part: the kind of reply, and for a report its template, areas, filters, order, number filter and file type. Anything else in it is not judged.

What the score does not say:

- An answer in words is judged by its kind only. Whether its figure is right is not checked here; the service works the figure out and has its own tests.
- We wrote the questions ourselves. They are not the organisers' questions, and knowing them helped us.

**Result:** not run yet against the final build. Do not quote a score until this line holds one.

## Usage figures

`usage.sql` reads the service's own Postgres and prints totals only: the median time from asking for a report to sharing it, and the number of people by role. Runs made by tests count too, so use a clean period for real figures. Chat messages follow `REPORT_CLOCK_START` and reports do not, so with it set the time from chat to share is empty.

## Test

`python3 -m unittest discover -s evaluation`, from `hackathon/reporting`.
