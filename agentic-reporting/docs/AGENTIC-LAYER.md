# The agentic AI layer

A short tour for architects. The whole system is in [ARCHITECTURE.md](ARCHITECTURE.md), the chat's contract in [CHAT-API.md](CHAT-API.md). Status: 23 December 2026, on made-up data.

## The idea in three sentences

People ask in their own words. The AI decides **what to look up and how to say it**; ordinary code decides **what the figures are, who may see them and what may happen**. Nothing the chat prepares is saved, sent or scheduled until a person presses the button.

## The picture

```mermaid
flowchart TB
  P[Person] --> UI[Any front end:<br/>app, report page, later a chatbot]
  UI -->|question, open report, sign-in| CHAT

  subgraph AGENT[Agentic AI layer]
    CHAT[Conversation service] <--> LOOP[Model with eleven tools]
    LOOP -->|asks for a tool| GATE[Gate: area, role, limits]
    LOOP -->|sentences| CHECK[Sentence checker]
  end

  GATE -->|approved measures, as this person| DATA[Protected data service]
  DATA --> SEM[Semantic layer: measures,<br/>dimensions, definitions]
  SEM --> DB[(Campaign data)]
  DATA -->|results| LOOP
  DATA -->|results| CHECK
  CHECK --> UI

  GATE -->|proposal or action card| UI
  UI -->|person confirms| ACT[Share, export, schedule, templates]
  ACT --> LOG[(Audit log)]

  W[Report writer:<br/>rules write, checker reads] --> DATA
  W -->|Word file| ACT
```

## What happens to one question

1. **Who is asking.** The front end passes on the sign-in. Role, areas and campaigns come from it, never from the page or from the model. In the demo, people can also pick a made-up person without signing in. That is a simulation, not security.
2. **Understand.** The model gets the question, the open report and the list of measures this person may use. If the question can mean two things, it asks back.
3. **Look up.** The model fills in a form: measure, split, filters, dates. It never writes SQL. The data service adds the person's own limits and answers.
4. **Outside your area.** When a look-up names a place outside the person's area, code takes the place out before anything is asked. The chat says so in the same words, whether or not the place exists.
5. **Write.** The model is told to write references to the results, and the server puts in the numbers. A number it types itself is checked like the rest.
6. **Check.** The figures in each sentence are compared with the results, with their places, dates and comparisons. What is found to contradict the results is corrected or left out. What can't be confirmed is marked "Not checked". The check has gaps, listed under [Not there yet](#not-there-yet).
7. **Show.** Text, chart or table, and for every figure "How is this counted?": the definition in words, the area and dates, and the number of records.
8. **Act.** Saving, sending, scheduling and exporting come as a card. The rules are asked when the card is shown and again when the person presses it. What was done and what the rules refused are both logged.

## The tools the model has

| Kind | Tools | Can it change anything? |
|---|---|---|
| Read figures | look up data, list the measures, list names of places and other values, say what the data doesn't hold | No |
| Read reports | find reports, read one, open a ready-made one | No |
| Ask | ask the person to choose, find people to send to | No |
| Suggest | propose a report or a change to one, prepare an action | Only after the person confirms |

## Two ways of writing

| | Chat | Report writer |
|---|---|---|
| For | Questions and changes to a report | Finished documents: a brief for the minister, a district action report, an end-of-campaign review, a dashboard as a document |
| Who writes | The model, checked sentence by sentence | Fixed rules. A model may only offer better wording, sentence by sentence; each offer is checked, and a person takes or refuses it |
| Works without AI | No, but in the app people can still build a question by tapping | Yes |

## Safeguards

- **One policy** decides for every tool, and the default is no access. The model can't widen it.
- **Missing is not zero.** Code takes the figure out for a place that sent no records, so it isn't shown as 0% or ranked lowest.
- **Where, not why.** The model is told to say what the records show and what is worth checking, and to blame nobody. It gives a reason only if one was recorded.
- **Daily limits:** cost for everyone together, and cost and questions for each person.
- **What the chat sends to the model provider:** the question and earlier messages of the same conversation; the person's role, area and campaigns; the open report's titles, notes and text; the list of measures and reports; and what the tools return, at most 40 rows for each table. For people a report can be sent to, that is role, place and an internal id. The chat adds no sign-in names, tokens or other people's conversations.
- **What the report writer sends:** only when somebody asks for better wording. Then it sends the sentences, the figures and names they refer to, and who the report is for.

## Plugging it into another product

The conversation service has one contract: a status call, a message call that streams typed events, and cards to confirm. The app and the report page both use it. A WhatsApp or other chatbot could be one more front end on the same contract; none is built yet. It would need an adapter for the cards, the sign-in, charts and the open report: [CHAT-API.md](CHAT-API.md) says what stands in the way.

To use it on other data, describe the measures and dimensions in the semantic layer and the roles in the policy. The contract and the flow stay the same. The model's instructions and some checks are written for health campaigns and would need adapting. We have tried it on health campaign data only.

## How well it works

Measured once, on 22 December 2026, with our own questions on made-up data, not an official test set. Of 36 questions kept back from tuning, 34 were right (94%). A question took a median of 4 seconds and cost about 2 US cents. The chat has changed since then, and we haven't repeated this measurement. Models are a setting; today Claude Sonnet answers questions.

## Not there yet

- A chatbot front end, and a connection to a running DIGIT 3 setup. Roles and tenants follow its public model.
- Weekly and monthly schedules by chat. The app's Send window offers them.
- The checker is careful and often can't confirm the wording of a correct sentence: in the run above, 22 of 61 sentences got no confirmation.
- It also lets some wrong sentences pass. It calls "the highest" wrong when a place is the lowest, but accepts "the second lowest" for the lowest one. The app's copy accepts a wrong count of places, such as "the lowest of 4 districts" when there are 3; the writer's copy leaves that unconfirmed. For ranks and counts, go by the chart or table.
- The chat engine's code is not in this copy yet. The contract and the report writer are.
