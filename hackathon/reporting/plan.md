# Unified plan: how the team comes together

> Superseded where they differ by `docs/DESIGN.md` and `docs/PLAN.md`: the backend is a new Java service, Airflow runs every background job, and the stages below describe the Python prototype.

One page for the whole team. Role details are in `plan/`; contracts are in `plan/00-shared-context.md`.

## Flow of work
Data views → report engine → agent → screen → QA. Frontend and agent start on mock data, so nobody waits.

## Stages
Each stage ends with a 15-minute integration on the shared branch. It is done only when the output can be shown.

### Stage 0: Agree (22 Dec)
| Who | Brings |
| --- | --- |
| All | Accept the report spec and API; answer the open questions |

**You can see:** agreed contracts and a named owner for each open question.

### Stage 1: Skeleton (22 Dec)
| Who | Delivers |
| --- | --- |
| Data | Area names, areas, distribution and target views |
| Backend 1 | API returning mock reports |
| Backend 2 | `/chat` returning mock spec, question and refusal |
| Frontend | Chat, table and column picker on mock data |
| QA | First 20 test questions |

**You can see:** a chat screen with a preview card of made-up data; ticking a column changes it.

### Stage 2: First real report (22 Dec)
| Who | Delivers |
| --- | --- |
| Data | Column dictionary; verified totals |
| Backend 1 | SQL builder for distribution |
| Backend 2 | Claude proposes a spec from a question |
| Frontend | Connected to the run API; logic and SQL panel |
| QA | Compares figures with verified totals |

**You can see:** real SMC coverage by ward and cycle, with its SQL.

### Stage 3: Agentic (23 Dec, 11:00)
| Who | Delivers |
| --- | --- |
| Data | Registration and user access views; demo users |
| Backend 1 | Role and area permissions |
| Backend 2 | Follow-ups, clarification, refusal |
| Frontend | Conversation and user switcher |
| QA | Permission and ambiguity tests; first score |

**You can see:** type "coverage by ward", answer a clarifying question, edit the preview, press Generate, then say "only below 80%". A district user is refused another district.

### Stage 4: Complete reports (23 Dec, 14:00)
| Who | Delivers |
| --- | --- |
| Data | Child delivery and stock views |
| Backend 1 | Background jobs, CSV and Excel, audit log |
| Backend 2 | Summary, why-drilldown, team templates |
| Frontend | Progress bar, trend chart, save and export |
| QA | Export and figure checks |

**You can see:** a masked child list with progress, a stock-in-hand report, a summary of gaps, and a downloaded file.

### Stage 5: Share and deploy (23 Dec, 16:00)
| Who | Delivers |
| --- | --- |
| Backend 1 and 2 | Email, schedule, threshold alert; deployment |
| Frontend | Share dialogs and audit view |
| QA | Full run on the server |

**You can see:** a report arrives by email, an alert fires, and it all runs on the server.

### Stage 6: Demo (23 Dec, 17:00)
| Who | Delivers |
| --- | --- |
| All | Freeze, three rehearsals, backup video |

**You can see:** the demo in `plan/06-demo-and-innovation.md`, with the test score and time saved.

## Working together
- One branch: `unifyhack`. Pull before you start; commit small changes in your own folder.
- Folders: `backend/` (engine, agent), `frontend/`, `catalog/`, `tests/`.
- A contract change needs agreement from everyone who uses it.
- At each stage, report: done, blocked, needs from others.
- The repository is public: no credentials, campaign numbers, real figures or personal data.
