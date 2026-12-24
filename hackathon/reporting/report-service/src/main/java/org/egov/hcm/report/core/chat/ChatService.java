package org.egov.hcm.report.core.chat;

import org.egov.hcm.report.core.template.TemplateService;
import org.egov.hcm.report.model.TemplateSearchRequestCriteria;
import org.egov.hcm.report.model.TemplateVisibility;
import java.text.NumberFormat;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.hcm.report.adapter.projecttree.BoundaryChildren;
import org.egov.hcm.report.core.Idempotency;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.chat.ChatAnswers.Answer;
import org.egov.hcm.report.core.config.Messages;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterRef;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.Output;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.insight.InsightRuleCode;
import org.egov.hcm.report.core.insight.InsightService;
import org.egov.hcm.report.core.run.PreviewService;
import org.egov.hcm.report.core.run.RunService;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.ScopeService;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.core.usage.AiBudget;
import org.egov.hcm.report.core.usage.MeteredLlm;
import org.egov.hcm.report.core.usage.MeteredLlm.Caller;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.Action;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ButtonAction;
import org.egov.hcm.report.model.ButtonActionCode;
import org.egov.hcm.report.model.ChatMessage;
import org.egov.hcm.report.model.ChatMessage.RoleEnum;
import org.egov.hcm.report.model.ChatMessage.TypeEnum;
import org.egov.hcm.report.model.ChatMessageCreateRequest;
import org.egov.hcm.report.model.ChatMessageCreateRequestReply;
import org.egov.hcm.report.model.ChatSessionCreateRequest;
import org.egov.hcm.report.model.ChoiceAction;
import org.egov.hcm.report.model.ChoiceOption;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Feature;
import org.egov.hcm.report.model.FilterValue;
import org.egov.hcm.report.model.FormAction;
import org.egov.hcm.report.model.FormField;
import org.egov.hcm.report.model.PreviewResult;
import org.egov.hcm.report.model.RefusalReason;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.ReportQuestion;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.RunSearchRequestCriteria;
import org.egov.hcm.report.model.RunStatus;
import org.egov.hcm.report.model.RunnableSpec;
import org.egov.hcm.report.model.SuggestedQuestion;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.LlmPort.Tool;
import org.egov.hcm.report.port.LlmPort.LlmException;
import org.egov.hcm.report.port.LlmPort.Reply;
import org.egov.hcm.report.port.LlmPort.Task;
import org.egov.hcm.report.port.LocalizationPort;
import org.egov.hcm.report.store.ChatRepository;
import org.egov.hcm.report.store.ChatRepository.Session;
import org.egov.hcm.report.store.ChatRepository.Turn;
import org.egov.hcm.report.store.InsightRepository.Card;
import org.egov.hcm.report.store.RunRepository.Run;
import org.egov.hcm.report.store.SpecStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Component
@EnableConfigurationProperties(ChatSettings.class)
public class ChatService {

    private static final Logger log = LoggerFactory.getLogger(ChatService.class);
    private static final int MAX_TEXT = 1200;
    private static final int MAX_OPTION = 80;
    private static final int MAX_OPTIONS = 6;
    private static final int MAX_AREAS_SHOWN = 50;
    private static final String DATES = "date_range";
    private static final String SENTENCE = "HCM_CHAT_";

    private record Starter(String template, String question) {
    }

    private static final List<Starter> STARTERS = List.of(new Starter("COVERAGE_BY_BOUNDARY", "SUGGEST_LOWEST_COVERAGE"),
            new Starter("STOCK_RECONCILIATION", "SUGGEST_STOCK"), new Starter("UNSYNCED_DEVICES", "SUGGEST_SYNC"),
            new Starter("COVERAGE_BY_BOUNDARY", "SUGGEST_PROGRESS"), new Starter("USER_PERFORMANCE", "SUGGEST_TEAM"),
            new Starter("STOCK_RECONCILIATION", "SUGGEST_LOW_STOCK"), new Starter("COVERAGE_BY_BOUNDARY", "SUGGEST_HIGHEST_COVERAGE"),
            new Starter("DATA_QUALITY_EXCEPTIONS", "SUGGEST_FAST_REGISTRATION"), new Starter("COVERAGE_BY_BOUNDARY", "SUGGEST_COVERAGE_CHANGE"));

    private static final Map<String, Starter> INSIGHT_QUESTIONS = Map.of(
            InsightRuleCode.STOCK_RISK.name(), new Starter("STOCK_RECONCILIATION", "SUGGEST_LOW_STOCK"),
            InsightRuleCode.BOUNDARIES_BEHIND_TARGET.name(), new Starter("COVERAGE_BY_BOUNDARY", "SUGGEST_LOWEST_COVERAGE"),
            InsightRuleCode.FORECAST_TO_TARGET.name(), new Starter("COVERAGE_BY_BOUNDARY", "SUGGEST_PROGRESS"));
    private static final Map<String, Set<String>> ASKED_BY_THE_SCREEN = Map.of(
            InsightRuleCode.STOCK_RISK.name(), Set.of("SUGGEST_STOCK"),
            InsightRuleCode.BOUNDARIES_BEHIND_TARGET.name(), Set.of("SUGGEST_LOWEST_COVERAGE"));
    private static final int MAX_STARTERS = 3;
    private static final String INSIDE = "INSIDE";
    private static final String BEFORE = "BEFORE";

    private record Figure(ResolvedSpec spec, Answer answer) {
    }

    private record Step(ReportSpec from, String kind, String ask, String column, String value) {
    }

    public record Opened(Session session, List<Card> cards, List<SuggestedQuestion> questions) {
    }

    public record History(Session session, List<ChatMessage> messages) {
    }

    private record Outcome(ChatMessage message, ReportSpec spec, String ref) {
    }

    private static final int MAX_SAVED = 20;

    private final ScopeService scopes;
    private final ScopeResolver resolver;
    private final SpecResolver specs;
    private final PreviewService previews;
    private final ChatTools tools;
    private final ChatAnswers answers;
    private final InsightService insights;
    private final BoundaryChildren areas;
    private final LocalizationPort labels;
    private final ConfigPort config;
    private final MeteredLlm llm;
    private final AiBudget budget;
    private final Map<String, ReentrantLock> inFlight = new ConcurrentHashMap<>();
    private final ChatRepository chats;
    private final SpecStore stored;
    private final Idempotency idempotency;
    private final Audit audit;
    private final TransactionTemplate transaction;
    private final ChatSettings settings;
    private final Clock clock;
    private final JsonMapper json;
    private final TemplateService saved;
    private final RunService runs;

    public ChatService(ScopeService scopes, ScopeResolver resolver, SpecResolver specs, PreviewService previews, ChatTools tools,
            ChatAnswers answers, InsightService insights, BoundaryChildren areas, LocalizationPort labels, ConfigPort config, MeteredLlm llm,
            AiBudget budget, ChatRepository chats, SpecStore stored, Idempotency idempotency, Audit audit, TransactionTemplate transaction,
            ChatSettings settings, Clock clock, JsonMapper json, TemplateService saved, RunService runs) {
        this.runs = runs;
        this.saved = saved;
        this.scopes = scopes;
        this.resolver = resolver;
        this.specs = specs;
        this.previews = previews;
        this.tools = tools;
        this.answers = answers;
        this.insights = insights;
        this.areas = areas;
        this.labels = labels;
        this.config = config;
        this.llm = llm;
        this.budget = budget;
        this.chats = chats;
        this.stored = stored;
        this.idempotency = idempotency;
        this.audit = audit;
        this.transaction = transaction;
        this.settings = settings;
        this.clock = clock;
        this.json = json;
    }

    public Opened open(ChatSessionCreateRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTenantId());
        ResolvedScope scope = scope(identity, request.getContextId());
        String hash = idempotency.hash(scope.scopeKey(), String.valueOf(request.getLocale()), String.valueOf(request.getTimezone()));
        Instant started = clock.instant();
        Session session = chats.insertOrGet(new Session(UUID.randomUUID(), scope.tenantId(), scope.contextId(), UUID.fromString(identity.uuid()),
                scope.scopeKey(), request.getLocale(), request.getTimezone(), request.getIdempotencyKey(), hash, started, started));
        if (!session.requestHash().equals(hash)) {
            throw Idempotency.conflict(request.getIdempotencyKey());
        }
        List<Card> cards = greeting(scope);
        return new Opened(session, cards, starters(scope, session, cards));
    }

    private List<Card> greeting(ResolvedScope scope) {
        if (settings.cards() == 0) {
            return List.of();
        }
        List<Card> own = insights.top(scope, null, false, false, settings.cards(), 0).items();
        if (!own.isEmpty()) {
            return own;
        }
        try {
            List<String> below = areas.of(scope);
            return below.isEmpty() ? own : insights.top(resolver.narrow(scope, below), null, false, false, settings.cards(), 0).items();
        } catch (ReportException e) {
            log.warn("chat opens without insights code={}", e.code());
            return own;
        }
    }

    // The screen words the first insight as a question itself, so its question is not offered twice. What the insights raise comes first;
    // the rest moves on with every chat this user opens, and starts over in other words when all have been shown.
    private List<SuggestedQuestion> starters(ResolvedScope scope, Session session, List<Card> cards) {
        int turn = turn(session);
        List<String> rules = cards.stream().map(Card::rule).distinct().toList();
        Set<String> asked = rules.isEmpty() ? Set.of() : ASKED_BY_THE_SCREEN.getOrDefault(rules.getFirst(), Set.of());
        List<Starter> open = runnable(scope).stream().filter(s -> !asked.contains(s.question())).toList();
        List<Starter> raised = rules.stream().skip(1).filter(INSIGHT_QUESTIONS::containsKey).map(INSIGHT_QUESTIONS::get).filter(open::contains)
                .distinct().limit(MAX_STARTERS).toList();
        List<Starter> others = new ArrayList<>(open);
        others.removeAll(raised);
        List<SuggestedQuestion> shown = new ArrayList<>(raised.stream().map(s -> starter(session, s, turn)).toList());
        int slots = MAX_STARTERS - raised.size();
        for (int i = 0; i < Math.min(slots, others.size()); i++) {
            int place = turn * slots + i;
            shown.add(starter(session, others.get(place % others.size()), place / others.size()));
        }
        return shown;
    }

    private static SuggestedQuestion starter(Session session, Starter starter, int wording) {
        String code = SENTENCE + starter.question();
        return new SuggestedQuestion(code, Messages.varied(session.locale(), code, wording, Map.of()));
    }

    private List<Starter> runnable(ResolvedScope scope) {
        Set<String> codes = tools.templates(scope).stream().map(Template::code).collect(Collectors.toSet());
        return STARTERS.stream().filter(s -> codes.contains(s.template())).toList();
    }

    private int turn(Session session) {
        return Math.max(0, chats.opened(session.tenantId(), session.owner()) - 1);
    }

    /** Questions this chat has not offered or been asked yet. */
    private List<String> unasked(ResolvedScope scope, Session session, List<Turn> history) {
        Set<String> seen = starters(scope, session, greeting(scope)).stream().map(SuggestedQuestion::getText).collect(Collectors.toSet());
        history.forEach(t -> {
            seen.add(t.user().getText());
            offered(t).forEach(option -> seen.add(option.getText()));
        });
        return runnable(scope).stream().map(s -> SENTENCE + s.question())
                .filter(code -> Messages.wordings(code).stream().noneMatch(w -> seen.contains(shortened(Messages.text(session.locale(), w, Map.of())))))
                .limit(MAX_STARTERS).map(code -> Messages.varied(session.locale(), code, turn(session), Map.of())).toList();
    }

    private static String shortened(String text) {
        return Grounding.plain(text, MAX_OPTION);
    }

    private static List<ChoiceOption> offered(Turn turn) {
        return turn.assistant().getActions() == null ? List.of() : turn.assistant().getActions().stream()
                .filter(ChoiceAction.class::isInstance).flatMap(action -> ((ChoiceAction) action).getOptions().stream()).toList();
    }

    private List<Action> suggestions(ResolvedScope scope, Session session, List<Turn> history) {
        return offer(unasked(scope, session, history));
    }

    private static List<Action> offer(List<String> texts) {
        List<String> shown = texts.stream().map(ChatService::shortened).distinct().limit(MAX_OPTIONS).toList();
        return shown.isEmpty() ? List.of() : List.of(choices(shown));
    }

    public History history(Identity identity, UUID id, int limit) {
        Session session = session(identity, id);
        scope(identity, session);
        List<ChatMessage> messages = chats.recent(id, limit).stream().flatMap(t -> List.of(t.user(), t.assistant()).stream()).toList();
        return new History(session, messages.subList(Math.max(0, messages.size() - limit), messages.size()));
    }

    public record Sent(ChatMessage message, org.egov.hcm.report.model.AiBudget budget) {
    }

    public Sent send(ChatMessageCreateRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTenantId());
        boolean typed = request.getText() != null && !request.getText().isBlank();
        if (typed == (request.getReply() != null)) {
            throw invalid("Send either text or reply.", "text");
        }
        Session session = session(identity, request.getSessionId());
        ResolvedScope scope = scope(identity, session);
        // ponytail: per-replica lock and one entry per user, a Postgres lease if the service runs on several replicas
        ReentrantLock lock = inFlight.computeIfAbsent(scope.tenantId() + "|" + identity.uuid(), key -> new ReentrantLock());
        if (!held(lock)) {
            throw new ReportException(ErrorCode.CHAT_TURN_IN_PROGRESS, "The assistant is still answering your last message.",
                    "Try again in a moment.", Map.of("retryAfterSeconds", String.valueOf(Math.max(1, (settings.turnWait().toMillis() + 999) / 1000))));
        }
        try {
            return turn(request, typed, identity, session, scope);
        } finally {
            lock.unlock();
        }
    }

    private boolean held(ReentrantLock lock) {
        try {
            return lock.tryLock(settings.turnWait().toMillis(), TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private Sent turn(ChatMessageCreateRequest request, boolean typed, Identity identity, Session session, ResolvedScope scope) {
        String hash = idempotency.hash(json.valueToTree(new ChatMessageCreateRequest().text(request.getText()).spec(request.getSpec())
                .reply(request.getReply())));
        var first = chats.turn(session.id(), request.getIdempotencyKey());
        if (first.isPresent()) {
            return sent(scope, session, replayed(first.get(), hash));
        }
        if (closed(session)) {
            throw new ReportException(ErrorCode.SESSION_CLOSED, "This chat was closed because it was not used for a while.",
                    "Open a new session and send the message again.", Map.of("sessionId", session.id().toString()));
        }
        List<Turn> history = chats.recent(session.id(), settings.historyTurns());
        String said = typed ? Grounding.plain(request.getText(), 2000) : said(request.getReply(), history);
        ReportSpec onScreen = request.getSpec() != null ? specs.resolve(request.getSpec(), scope).toSpec()
                : history.stream().map(Turn::spec).filter(s -> s != null).reduce((a, b) -> b).orElse(null);
        Instant started = clock.instant();
        ChatMessage user = new ChatMessage(UUID.randomUUID(), session.id(), RoleEnum.USER, started.atOffset(ZoneOffset.UTC))
                .text(Grounding.plain(said, MAX_TEXT));
        long clocked = System.nanoTime();
        List<Reply> replies = new ArrayList<>();
        Outcome outcome;
        try {
            Optional<Step> step = typed ? Optional.empty() : step(request.getReply(), history);
            outcome = step.map(s -> follow(identity, scope, session, history, s)).orElse(null);
            if (outcome == null) {
                outcome = converse(identity, scope, session, history, onScreen, said, replies, request.getIdempotencyKey());
            }
        } catch (LlmException e) {
            audit.record(scope, AuditAction.CHAT_TURN, ObjectTypeEnum.CHAT_SESSION, session.id().toString(), OutcomeEnum.FAILED,
                    ErrorCode.ASSISTANT_UNAVAILABLE, List.of(), Map.of("cause", e.getMessage()));
            throw new ReportException(ErrorCode.ASSISTANT_UNAVAILABLE, "The assistant is not available right now.",
                    "You can still use the report catalogue.", Map.of());
        } catch (ReportException e) {
            if (e.code() == ErrorCode.AI_QUOTA_EXCEEDED) {
                audit.record(scope, AuditAction.CHAT_TURN, ObjectTypeEnum.CHAT_SESSION, session.id().toString(), OutcomeEnum.FAILED,
                        ErrorCode.AI_QUOTA_EXCEEDED, List.of(), Map.of("limit", e.params().get("limit")));
            }
            throw e;
        }
        Outcome reached = outcome;
        String tool = replies.isEmpty() ? ChatTools.ANSWER : String.valueOf(replies.getLast().tool());
        String model = replies.isEmpty() ? "none" : replies.getLast().model();
        Turn turn = new Turn(session.id(), request.getIdempotencyKey(), hash, user, outcome.message(),
                outcome.spec() != null ? outcome.spec() : request.getSpec() == null ? null : onScreen, tool, model,
                replies.stream().mapToLong(Reply::inputTokens).sum(), replies.stream().mapToLong(Reply::outputTokens).sum(),
                (System.nanoTime() - clocked) / 1_000_000);
        boolean added = Boolean.TRUE.equals(transaction.execute(status -> {
            if (!chats.append(turn)) {
                return false;
            }
            if (reached.ref() != null) {
                stored.save(reached.ref(), scope.tenantId(), scope.contextId(), session.owner(), reached.spec(), clock.instant());
            }
            return true;
        }));
        if (!added) {
            return sent(scope, session, replayed(chats.turn(session.id(), request.getIdempotencyKey()).orElseThrow(), hash));
        }
        record(scope, session, turn);
        return sent(scope, session, outcome.message());
    }

    private Sent sent(ResolvedScope scope, Session session, ChatMessage message) {
        return new Sent(message, budget.today(caller(scope, session, null)));
    }

    private static Caller caller(ResolvedScope scope, Session session, String turnKey) {
        return new Caller(scope.tenantId(), scope.contextId(), UUID.fromString(scope.userUuid()), scope.role().role(), scope.scopeKey(),
                session.id(), turnKey, 0, null);
    }

    public Instant expiresAt(Session session) {
        return session.lastActivityAt().plus(settings.idleTimeout());
    }

    public boolean closed(Session session) {
        return !clock.instant().isBefore(expiresAt(session));
    }

    private void record(ResolvedScope scope, Session session, Turn turn) {
        RefusalReason refusal = turn.assistant().getRefusalReason();
        Map<String, Object> detail = new LinkedHashMap<>(Map.of("messageId", turn.assistant().getId().toString(),
                "type", turn.assistant().getType().getValue(), "tool", turn.tool(), "model", turn.model(), "latencyMs", turn.latencyMs()));
        if (refusal != null) {
            detail.put("refusalReason", refusal.getValue());
        }
        audit.record(scope, AuditAction.CHAT_TURN, ObjectTypeEnum.CHAT_SESSION, session.id().toString(),
                refusal == null ? OutcomeEnum.SUCCESS : OutcomeEnum.REFUSED,
                refusal == RefusalReason.OUT_OF_SCOPE ? ErrorCode.OUT_OF_SCOPE : null, List.of(), detail);
    }

    private Outcome converse(Identity identity, ResolvedScope scope, Session session, List<Turn> history, ReportSpec onScreen, String said,
            List<Reply> replies, String turnKey) {
        List<Template> templates = tools.templates(scope);
        if (templates.isEmpty()) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Your role may not run any report.",
                    "No report is enabled for your role in this campaign.", Map.of());
        }
        String system = tools.system(scope, templates);
        Map<String, Object> facts = facts(scope, session, history, onScreen, said);
        List<TemplateService.Found> mine = savedReports(identity, session);
        List<Tool> offered = new ArrayList<>(tools.tools(templates));
        Map<String, Run> past = pastReports(identity, scope);
        offered.add(tools.openSaved(Stream.concat(mine.stream().map(f -> f.saved().code()), past.keySet().stream()).toList()));
        facts.put("savedReports", mine.stream().map(f -> Map.of("code", f.saved().code(), "name", f.saved().name(),
                "report", f.base().code(), "for", f.saved().visibility())).toList());
        facts.put("pastReports", described(scope, session, past));
        List<Map<String, Object>> found = new ArrayList<>();
        List<String> problems = new ArrayList<>();
        Caller caller = caller(scope, session, turnKey);
        for (int round = 0; round < settings.rounds(); round++) {
            facts.put("areasFound", found);
            facts.put("problems", problems);
            String sent = json.writeValueAsString(facts);
            Reply reply = llm.ask(caller.atRound(round), Task.CHAT, system, sent, offered);
            replies.add(reply);
            try {
                switch (reply.tool()) {
                    case null -> problems.add("You must call exactly one tool.");
                    case ChatTools.FIND_AREAS -> found.add(lookup(scope, session, reply.input()));
                    case ChatTools.ASK -> {
                        return question(session, reply.input(), sent);
                    }
                    case ChatTools.REFUSE -> {
                        return refusal(scope, session, history, RefusalReason.fromValue(reply.input().path("reason").asString()),
                                reply.input().path("text").asString(), sent);
                    }
                    case ChatTools.PROPOSE -> {
                        return preview(identity, scope, session, history, tools.spec(reply.input(), scope, session.locale(), session.timezone()));
                    }
                    case ChatTools.OPEN_SAVED -> {
                        String code = reply.input().path("code").asString();
                        if (code.equals(ChatTools.NONE)) {
                            return noneSaved(session, mine.isEmpty() && past.isEmpty());
                        }
                        return past.containsKey(code) ? openPast(scope, session, past.get(code))
                                : openSaved(identity, scope, session, history, mine, code);
                    }
                    case ChatTools.ANSWER -> {
                        return answer(identity, scope, session, history, reply.input());
                    }
                    default -> problems.add("There is no such tool.");
                }
            } catch (ReportException e) {
                switch (e.code()) {
                    case OUT_OF_SCOPE -> {
                        return refusal(scope, session, history, RefusalReason.OUT_OF_SCOPE, null, sent);
                    }
                    case FEATURE_NOT_ALLOWED -> {
                        return refusal(scope, session, history, RefusalReason.FEATURE_NOT_ALLOWED, null, sent);
                    }
                    case INVALID_SPEC, INVALID_REQUEST -> problems.add(e.description() + " " + e.params());
                    default -> throw e;
                }
            } catch (IllegalArgumentException e) {
                problems.add("The call had a value that is not allowed.");
            }
        }
        return new Outcome(message(session, TypeEnum.QUESTION, words(session, "REWORD"), suggestions(scope, session, history)), null, null);
    }

    private Map<String, Object> facts(ResolvedScope scope, Session session, List<Turn> history, ReportSpec onScreen, String said) {
        Map<String, Object> campaign = new LinkedHashMap<>();
        campaign.put("today", LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC).toString());
        if (scope.campaign() != null) {
            campaign.put("type", scope.campaign().type());
            campaign.put("startDate", String.valueOf(scope.campaign().startDate()));
            campaign.put("endDate", String.valueOf(scope.campaign().endDate()));
        }
        Map<String, Object> facts = new LinkedHashMap<>();
        facts.put("campaign", campaign);
        facts.put("yourAreas", named(scope, session, scope.codes().stream().sorted().limit(MAX_AREAS_SHOWN).toList(), scope.boundaryType()));
        facts.put("areaTypes", config.boundaryTypes().subList(scope.level() - 1, config.boundaryTypes().size()));
        facts.put("history", history.stream().map(t -> Map.of("user", t.user().getText(), "assistant", t.assistant().getText(),
                "type", t.assistant().getType().getValue())).toList());
        facts.put("currentSpec", onScreen);
        facts.put("message", said);
        return facts;
    }

    // ponytail: reads every area of one type per lookup, an indexed name search if a tenant has very many areas
    private Map<String, Object> lookup(ResolvedScope scope, Session session, JsonNode input) {
        String type = input.path("area_type").asString();
        String name = input.path("name").asString().strip();
        int level = config.level(type).orElseThrow(() -> ReportException.invalidSpec("There is no such area type.", Map.of("field", "area_type")));
        List<String> codes = level < scope.level() ? List.of() : areas.at(scope, level);
        Map<String, String> names = codes.isEmpty() ? Map.of() : labels.labels(scope.tenantId(), session.locale(), codes);
        String wanted = name.toLowerCase(Locale.ROOT);
        List<String> matches = codes.stream().filter(code -> code.toLowerCase(Locale.ROOT).contains(wanted)
                || names.getOrDefault(code, "").toLowerCase(Locale.ROOT).contains(wanted)).toList();
        Map<String, Object> result = new LinkedHashMap<>(Map.of("searched", name, "areaType", type,
                "matches", named(scope, session, matches.stream().limit(settings.areaMatches()).toList(), type)));
        if (matches.size() > settings.areaMatches()) {
            result.put("more", true);
        }
        return result;
    }

    private List<Map<String, String>> named(ResolvedScope scope, Session session, List<String> codes, String type) {
        Map<String, String> names = codes.isEmpty() ? Map.of() : labels.labels(scope.tenantId(), session.locale(), codes);
        return codes.stream().map(code -> Map.of("code", code, "name", names.getOrDefault(code, code), "type", type)).toList();
    }

    private Outcome question(Session session, JsonNode input, String sent) {
        String asked = Grounding.plain(input.path("question").asString(), MAX_TEXT);
        List<String> options = ChatTools.strings(input.path("options")).stream().map(o -> Grounding.plain(o, MAX_OPTION))
                .filter(o -> !o.isEmpty()).distinct().limit(MAX_OPTIONS).toList();
        if (asked.isEmpty() || !Grounding.grounded(asked + " " + String.join(" ", options), sent)) {
            throw ReportException.invalidSpec("The question has a number that is not in the data you were given.", Map.of("field", "question"));
        }
        List<Action> actions = new ArrayList<>();
        if (!options.isEmpty()) {
            actions.add(choices(options));
        }
        if (input.path("ask_for_dates").asBoolean(false)) {
            actions.add(new FormAction(FormAction.KindEnum.FORM, "act-" + UUID.randomUUID(), List.of(
                    new FormField(FormField.KindEnum.DATE_RANGE, DATES, "HCM_REPORT_FILTER_DATE_RANGE").required(true)))
                    .labelCode("HCM_CHAT_REPORT_OPTIONS"));
        }
        return new Outcome(message(session, TypeEnum.QUESTION, asked, actions), null, null);
    }

    private Outcome refusal(ResolvedScope scope, Session session, List<Turn> history, RefusalReason reason, String text, String sent) {
        String shown = Grounding.plain(text, MAX_TEXT);
        List<Action> instead = suggestions(scope, session, history);
        if (reason == RefusalReason.OUT_OF_SCOPE) {
            List<String> own = named(scope, session, scope.codes().stream().sorted().limit(MAX_OPTIONS).toList(), scope.boundaryType())
                    .stream().map(a -> a.get("name")).toList();
            shown = Grounding.plain(Messages.text(session.locale(), SENTENCE + "REFUSAL_OUT_OF_SCOPE",
                    Map.of("areas", String.join(", ", own))), MAX_TEXT);
            instead = offer(own);
        } else if (shown.isEmpty() || !Grounding.grounded(shown, sent)) {
            shown = words(session, "REFUSAL_" + reason.getValue());
        }
        return new Outcome(message(session, TypeEnum.REFUSAL, shown, instead).refusalReason(reason), null, null);
    }

    private Outcome preview(Identity identity, ResolvedScope scope, Session session, List<Turn> history, ReportSpec spec) {
        boolean undecided = spec.getFormat() == null;
        if (undecided) {
            spec.format(ReportFormat.fromValue(output(spec).formats().getFirst()));
        }
        PreviewResult preview = previews.preview(identity, json.convertValue(spec, RunnableSpec.class), null, asked(history, spec));
        boolean tooLargeForFormat = preview.getAdvisory() != null && !Boolean.TRUE.equals(preview.getAdvisory().getContinueAllowed());
        undecided |= tooLargeForFormat;
        List<ReportFormat> formats = undecided ? formats(spec, preview.getEstimate().getRows()) : List.of();
        if (undecided) {
            preview.getSpec().format(null);
            preview.getQuestions().stream().flatMap(q -> q.getOptions().stream()).filter(o -> o.getSpec() != null).forEach(o -> o.getSpec().format(null));
        }
        int rows = preview.getEstimate().getRows();
        int parts = preview.getFilePlan().getParts();
        String text = Messages.text(session.locale(), SENTENCE + (undecided ? "PREVIEW" : "PREVIEW_FORMAT"), Map.of("rows", String.valueOf(rows),
                "parts", String.valueOf(parts), "format", preview.getFilePlan().getFormat().getValue()));
        String ref = "chat-" + UUID.randomUUID();
        if (rows == 0) {
            return new Outcome(message(session, TypeEnum.PREVIEW, words(session, "EMPTY"), offer(wider(identity, scope, session, history, spec, preview.getSpec())))
                    .preview(preview), preview.getSpec(), ref);
        }
        if (preview.getAdvisory() != null) {
            List<Action> narrower = new ArrayList<>(List.of(button(ButtonActionCode.GENERATE_REPORT, ref, "GENERATE").formats(formats)));
            narrower.addAll(offer(narrower(scope, session, spec)));
            return new Outcome(message(session, TypeEnum.PREVIEW, large(session.locale(), rows), narrower).preview(preview), preview.getSpec(), ref);
        }
        List<Action> actions = List.of(button(ButtonActionCode.GENERATE_REPORT, ref, "GENERATE").formats(formats),
                scope.role().features().contains(Feature.SCHEDULE) ? button(ButtonActionCode.SCHEDULE, ref, "SCHEDULE").formats(formats)
                        : button(ButtonActionCode.SAVE_TEMPLATE, ref, "SAVE_TEMPLATE"));
        return new Outcome(message(session, TypeEnum.PREVIEW, text, actions).preview(preview), preview.getSpec(), ref);
    }

    private static Set<String> asked(List<Turn> history, ReportSpec spec) {
        return history.stream().map(t -> t.assistant().getPreview()).filter(p -> p != null && p.getQuestions() != null
                && spec.getTemplateCode().equals(p.getSpec().getTemplateCode())).flatMap(p -> p.getQuestions().stream())
                .map(ReportQuestion::getKey).collect(Collectors.toSet());
    }

    static String large(String locale, int rows) {
        Locale language = Locale.of(locale == null ? "en" : locale.split("[_-]", 2)[0]);
        return Messages.text(locale, SENTENCE + "LARGE", Map.of("rows", NumberFormat.getIntegerInstance(language).format(rows)));
    }

    private List<String> narrower(ResolvedScope scope, Session session, ReportSpec spec) {
        List<String> options = new ArrayList<>();
        if (tools.templates(scope).stream().flatMap(t -> t.sheets().stream()).anyMatch(sheet -> sheet.layout() == Layout.AGGREGATE)) {
            options.add(words(session, "TRY_SUMMARY"));
        }
        options.add(words(session, "TRY_ONE_AREA"));
        if (filterOf(spec, FilterType.DATE_RANGE).isPresent()) {
            options.add(words(session, "TRY_SOME_DATES"));
        }
        return options;
    }

    private List<String> wider(Identity identity, ResolvedScope scope, Session session, List<Turn> history, ReportSpec spec,
            ReportSpec shown) {
        List<String> options = new ArrayList<>();
        if (shown.getSheets().stream().anyMatch(sheet -> sheet.getRowFilter() != null)) {
            options.add(words(session, "TRY_ALL_ROWS"));
        } else {
            levelWithRows(identity, scope, spec, shown).ifPresent(type -> options.add(Messages.text(session.locale(), SENTENCE + "TRY_LEVEL",
                    Map.of("level", labels.labels(scope.tenantId(), session.locale(), List.of(type)).getOrDefault(type, type)))));
        }
        Map<String, FilterValue> asked = spec.getFilters() == null ? Map.of() : spec.getFilters();
        if (filterOf(spec, FilterType.DATE_RANGE).filter(asked::containsKey).isPresent()) {
            options.add(words(session, "TRY_ALL_DATES"));
        }
        if (filterOf(spec, FilterType.CYCLE).filter(asked::containsKey).isPresent()) {
            options.add(words(session, "TRY_ALL_CYCLES"));
        }
        if (spec.getBoundaryCodes() != null && !spec.getBoundaryCodes().isEmpty()) {
            options.add(words(session, "TRY_ALL_AREAS"));
        }
        return options.isEmpty() ? unasked(scope, session, history) : options;
    }

    private Optional<String> filterOf(ReportSpec spec, FilterType type) {
        return config.template(spec.getTemplateCode()).stream().flatMap(t -> t.filters().stream()).map(FilterRef::key)
                .filter(key -> config.filter(key).filter(f -> f.type() == type).isPresent()).findFirst();
    }

    private Optional<String> levelWithRows(Identity identity, ResolvedScope scope, ReportSpec spec, ReportSpec shown) {
        String key = filterOf(spec, FilterType.BOUNDARY_LEVEL).orElse(null);
        if (key == null) {
            return Optional.empty();
        }
        FilterValue empty = shown.getFilters() == null ? null : shown.getFilters().get(key);
        List<String> others = config.boundaryTypes().stream().skip(scope.level() - 1L)
                .filter(type -> empty == null || empty.getValues() == null || !empty.getValues().contains(type)).limit(settings.levelTries()).toList();
        for (String type : others) {
            Map<String, FilterValue> filters = new LinkedHashMap<>(spec.getFilters() == null ? Map.of() : spec.getFilters());
            filters.put(key, new FilterValue().values(List.of(type)));
            try {
                if (previews.preview(identity, json.convertValue(spec, RunnableSpec.class).filters(filters), null).getEstimate().getRows() > 0) {
                    return Optional.of(type);
                }
            } catch (ReportException e) {
                if (e.code() != ErrorCode.INVALID_SPEC && e.code() != ErrorCode.INVALID_REQUEST) {
                    return Optional.empty();
                }
            }
        }
        return Optional.empty();
    }

    private Output output(ReportSpec spec) {
        return config.template(spec.getTemplateCode()).map(Template::output)
                .orElseThrow(() -> ReportException.invalidSpec("There is no such report.", Map.of("field", "templateCode")));
    }

    private List<ReportFormat> formats(ReportSpec spec, int rows) {
        Output output = output(spec);
        return output.formats().stream().map(ReportFormat::fromValue)
                .filter(format -> format != ReportFormat.PDF || rows <= output.rowLimits().get(format.getValue()).rows()).toList();
    }

    private List<TemplateService.Found> savedReports(Identity identity, Session session) {
        TemplateSearchRequestCriteria criteria = new TemplateSearchRequestCriteria().tenantId(identity.tenantId())
                .contextId(session.contextId()).visibility(List.of(TemplateVisibility.USER, TemplateVisibility.TEAM));
        return saved.search(identity, criteria, MAX_SAVED, 0).items();
    }

    // Letters, not run ids: a digit in the facts would let the model write that number in a sentence.
    private Map<String, Run> pastReports(Identity identity, ResolvedScope scope) {
        if (settings.pastReports() == 0) {
            return Map.of();
        }
        RunSearchRequestCriteria criteria = new RunSearchRequestCriteria().contextId(scope.contextId()).status(List.of(RunStatus.COMPLETED));
        Map<String, Run> past = new LinkedHashMap<>();
        runs.search(identity, criteria, settings.pastReports(), 0).page().items().stream()
                .filter(run -> run.templateCode() != null && run.scopeKey().equals(scope.scopeKey()))
                .forEach(run -> past.put("past-" + (char) ('a' + past.size()), run));
        return past;
    }

    private List<Map<String, Object>> described(ResolvedScope scope, Session session, Map<String, Run> past) {
        List<String> codes = past.values().stream().flatMap(run -> areaCodes(run).stream()).distinct().toList();
        Map<String, String> names = codes.isEmpty() ? Map.of() : labels.labels(scope.tenantId(), session.locale(), codes);
        return past.entrySet().stream().map(entry -> {
            Run run = entry.getValue();
            List<String> levels = new ArrayList<>();
            run.spec().path("filters").forEachEntry((key, value) -> {
                if (config.filter(key).filter(f -> f.type() == FilterType.BOUNDARY_LEVEL).isPresent()) {
                    levels.addAll(ChatTools.strings(value.path("values")));
                }
            });
            return Map.<String, Object>of("code", entry.getKey(), "report", run.templateCode(), "areas", areaNames(session, run, names),
                    "areaTypes", levels, "format", run.format(), "date", createdOn(run));
        }).toList();
    }

    private static List<String> areaCodes(Run run) {
        return ChatTools.strings(run.spec().path("boundaryCodes")).stream().limit(MAX_OPTIONS).toList();
    }

    private static List<String> areaNames(Session session, Run run, Map<String, String> names) {
        List<String> codes = areaCodes(run);
        return codes.isEmpty() ? List.of(words(session, "ALL_AREAS")) : codes.stream().map(code -> names.getOrDefault(code, code)).toList();
    }

    private static String createdOn(Run run) {
        return LocalDate.ofInstant(run.createdAt(), ZoneId.of(run.timezone())).toString();
    }

    private Outcome openPast(ResolvedScope scope, Session session, Run run) {
        String title = config.template(run.templateCode()).map(Template::titleCode).orElse(run.templateCode());
        Map<String, String> names = labels.labels(scope.tenantId(), session.locale(),
                Stream.concat(Stream.of(title), areaCodes(run).stream()).toList());
        String text = Messages.text(session.locale(), SENTENCE + "PAST_REPORT", Map.of("report", names.getOrDefault(title, title),
                "areas", String.join(", ", areaNames(session, run, names)), "date", createdOn(run), "format", run.format()));
        return new Outcome(message(session, TypeEnum.ANSWER, Grounding.plain(text, MAX_TEXT),
                List.of(button(ButtonActionCode.OPEN_REPORT, run.id().toString(), "OPEN_REPORT").labelCode("HCM_RA_USAGE_OPEN"))), null, null);
    }

    private Outcome noneSaved(Session session, boolean empty) {
        return new Outcome(message(session, TypeEnum.QUESTION, words(session, empty ? "NONE_SAVED" : "NONE_LIKE_IT"),
                List.of(choices(List.of(words(session, "MAKE_IT"))))), null, null);
    }

    private Outcome openSaved(Identity identity, ResolvedScope scope, Session session, List<Turn> history,
            List<TemplateService.Found> mine, String code) {
        TemplateService.Found found = mine.stream().filter(f -> f.saved().code().equals(code)).findFirst()
                .orElseThrow(() -> ReportException.invalidSpec("There is no such saved report.", Map.of("field", "code")));
        ReportSpec spec = json.convertValue(found.saved().spec(), ReportSpec.class)
                .tenantId(scope.tenantId()).contextId(scope.contextId()).locale(session.locale()).timezone(session.timezone());
        Outcome shown = preview(identity, scope, session, history, spec);
        shown.message().setText(Grounding.plain(Messages.text(session.locale(), SENTENCE + "SAVED",
                Map.of("name", found.saved().name())) + " " + shown.message().getText(), MAX_TEXT));
        return shown;
    }

    private Outcome answer(Identity identity, ResolvedScope scope, Session session, List<Turn> history, JsonNode input) {
        return answer(identity, scope, session, history, tools.spec(input, scope, session.locale(), session.timezone()), input.path("column").asString(),
                input.path("ask").asString());
    }

    private Outcome answer(Identity identity, ResolvedScope scope, Session session, List<Turn> history, ReportSpec asked, String column,
            String ask) {
        ResolvedScope narrowed = scopes.resolve(identity, session.contextId(), asked.getBoundaryCodes(), ObjectTypeEnum.CHAT_SESSION,
                session.id().toString());
        Figure figure = figure(narrowed, session, asked, column, ask);
        String ref = "chat-" + UUID.randomUUID();
        ReportSpec held = figure.spec().toSpec();
        List<Action> actions = new ArrayList<>(List.of(button(ButtonActionCode.GENERATE_REPORT, ref, "GENERATE").formats(formats(asked, 0))));
        nextStep(scope, session, history, held, figure.answer(), column, ask).ifPresent(actions::add);
        return new Outcome(message(session, TypeEnum.ANSWER, Grounding.plain(figure.answer().text(), MAX_TEXT), actions), held, ref);
    }

    // The server holds what each step means in the option's code, so picking one needs no model and always asks what was offered.
    private Optional<Action> nextStep(ResolvedScope scope, Session session, List<Turn> history, ReportSpec held, Answer answer,
            String column, String ask) {
        Set<String> seen = history.stream().flatMap(t -> offered(t).stream()).map(ChoiceOption::getCode).collect(Collectors.toSet());
        if (answer.area() != null && !seen.contains(code(INSIDE, ask, column, answer.area()))
                && hasSeveralInside(scope, session, held, answer.area(), column, ask)) {
            return Optional.of(step(Messages.varied(session.locale(), SENTENCE + "STEP_" + ask, turn(session),
                    Map.of("measure", answer.measure(), "area", answer.place())), code(INSIDE, ask, column, answer.area())));
        }
        if (answer.earlierCycle() != null && filterOf(held, FilterType.CYCLE).isPresent()) {
            String cycle = answer.earlierCycle().toString();
            String code = code(BEFORE, ask, column, cycle);
            return seen.contains(code) ? Optional.empty()
                    : Optional.of(step(Messages.varied(session.locale(), SENTENCE + "STEP_CYCLE", turn(session), Map.of("cycle", cycle)), code));
        }
        return Optional.empty();
    }

    private static String code(String... parts) {
        return String.join("|", parts);
    }

    private boolean hasSeveralInside(ResolvedScope scope, Session session, ReportSpec held, String area, String column, String ask) {
        try {
            return figure(resolver.narrow(scope, List.of(area)), session, inside(held, area), column, ask).answer().areas() > 1;
        } catch (RuntimeException e) {
            log.info("no next step inside the area cause={}", e.getClass().getSimpleName());
            return false;
        }
    }

    private static Action step(String text, String code) {
        return new ChoiceAction(ChoiceAction.KindEnum.CHOICE, "act-" + UUID.randomUUID(),
                List.of(new ChoiceOption(code, shortened(text)))).multiple(false).labelCode("HCM_CHAT_PICK_ONE");
    }

    private static Optional<Step> step(ChatMessageCreateRequestReply reply, List<Turn> history) {
        return history.stream().filter(t -> t.assistant().getType() == TypeEnum.ANSWER && t.spec() != null && t.assistant().getActions() != null)
                .filter(t -> t.assistant().getActions().stream().anyMatch(a -> a instanceof ChoiceAction c && c.getId().equals(reply.getActionId())))
                .findFirst().map(t -> {
                    String[] parts = reply.getOptionCodes().getFirst().split("\\|", 4);
                    return new Step(t.spec(), parts[0], parts[1], parts[2], parts[3]);
                });
    }

    private Outcome follow(Identity identity, ResolvedScope scope, Session session, List<Turn> history, Step step) {
        try {
            ReportSpec asked = step.kind().equals(INSIDE) ? inside(step.from(), step.value()) : inCycle(step.from(), Long.valueOf(step.value()));
            return answer(identity, scope, session, history, asked, step.column(), step.ask());
        } catch (ReportException e) {
            return switch (e.code()) {
                case INVALID_SPEC, INVALID_REQUEST, OUT_OF_SCOPE, FEATURE_NOT_ALLOWED -> null;
                default -> throw e;
            };
        }
    }

    private ReportSpec inside(ReportSpec held, String area) {
        Map<String, FilterValue> filters = new LinkedHashMap<>(held.getFilters() == null ? Map.of() : held.getFilters());
        filterOf(held, FilterType.BOUNDARY_LEVEL).ifPresent(filters::remove);
        return json.convertValue(held, ReportSpec.class).boundaryCodes(List.of(area)).filters(filters);
    }

    private ReportSpec inCycle(ReportSpec held, Long cycle) {
        Map<String, FilterValue> filters = new LinkedHashMap<>(held.getFilters() == null ? Map.of() : held.getFilters());
        filterOf(held, FilterType.CYCLE).ifPresent(key -> filters.put(key, new FilterValue().values(List.of(cycle))));
        return json.convertValue(held, ReportSpec.class).filters(filters);
    }

    private Figure figure(ResolvedScope narrowed, Session session, ReportSpec asked, String column, String ask) {
        ResolvedSpec spec = specs.resolve(asked, narrowed);
        Answer answer = answers.answer(spec, column, ask, session.locale());
        String levelFilter = filterOf(asked, FilterType.BOUNDARY_LEVEL).orElse(null);
        // One area is not lowest or highest of anything, and the top may have no target: compare the next level with several areas.
        for (int level = answer.level() + 1; answer.areas() < 2 && !ask.equals("OVERALL") && levelFilter != null
                && level <= config.boundaryTypes().size(); level++) {
            Map<String, FilterValue> filters = new LinkedHashMap<>(asked.getFilters() == null ? Map.of() : asked.getFilters());
            filters.put(levelFilter, new FilterValue().values(List.of(config.boundaryTypes().get(level - 1))));
            ResolvedSpec deeper;
            try {
                deeper = specs.resolve(json.convertValue(asked, ReportSpec.class).filters(filters), narrowed);
            } catch (ReportException e) {
                break;
            }
            Answer compared = answers.answer(deeper, column, ask, session.locale());
            if (compared.areas() > 1) {
                spec = deeper;
                answer = compared;
            }
        }
        return new Figure(spec, answer);
    }

    private String said(ChatMessageCreateRequestReply reply, List<Turn> history) {
        List<Action> offered = history.stream().flatMap(t -> t.assistant().getActions() == null ? List.<Action>of().stream()
                : t.assistant().getActions().stream()).toList();
        for (Action action : offered) {
            if (action instanceof ChoiceAction choice && choice.getId().equals(reply.getActionId())) {
                List<String> codes = reply.getOptionCodes() == null ? List.of() : reply.getOptionCodes();
                Map<String, String> texts = choice.getOptions().stream().collect(Collectors.toMap(ChoiceOption::getCode, ChoiceOption::getText));
                if (codes.isEmpty() || reply.getValues() != null && !reply.getValues().isEmpty() || !texts.keySet().containsAll(codes)
                        || codes.size() > 1 && !Boolean.TRUE.equals(choice.getMultiple())) {
                    throw invalid("Pick from the options of the question.", "reply.optionCodes");
                }
                return codes.stream().map(texts::get).collect(Collectors.joining(", "));
            }
            if (action instanceof FormAction form && form.getId().equals(reply.getActionId())) {
                Map<String, Object> values = reply.getValues() == null ? Map.of() : reply.getValues();
                if (!values.keySet().equals(Set.of(DATES)) || !(values.get(DATES) instanceof Map<?, ?> range)) {
                    throw invalid("Fill in the fields of the form, and no others.", "reply.values");
                }
                try {
                    return "Dates from " + LocalDate.parse(String.valueOf(range.get("from"))) + " to " + LocalDate.parse(String.valueOf(range.get("to")));
                } catch (DateTimeParseException e) {
                    throw invalid("Dates are written as yyyy-mm-dd.", "reply.values." + DATES);
                }
            }
        }
        throw invalid("No recent question has this action.", "reply.actionId");
    }

    private ChatMessage message(Session session, TypeEnum type, String text, List<Action> actions) {
        return new ChatMessage(UUID.randomUUID(), session.id(), RoleEnum.ASSISTANT, clock.instant().atOffset(ZoneOffset.UTC))
                .type(type).text(text).actions(actions);
    }

    private static String words(Session session, String code) {
        return Messages.text(session.locale(), SENTENCE + code, Map.of());
    }

    private static ChoiceAction choices(List<String> texts) {
        List<ChoiceOption> options = new ArrayList<>();
        texts.forEach(text -> options.add(new ChoiceOption(String.valueOf(options.size() + 1), text)));
        return new ChoiceAction(ChoiceAction.KindEnum.CHOICE, "act-" + UUID.randomUUID(), options).multiple(false).labelCode("HCM_CHAT_PICK_ONE");
    }

    private static ButtonAction button(ButtonActionCode action, String ref, String label) {
        return new ButtonAction(ButtonAction.KindEnum.BUTTON, action, ref).labelCode("HCM_CHAT_ACTION_" + label);
    }

    private ResolvedScope scope(Identity identity, String contextId) {
        ResolvedScope scope = resolver.resolve(identity, contextId);
        if (!scope.role().features().contains(Feature.CHAT)) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Your role cannot use this feature.",
                    "The assistant is not enabled for your role.", Map.of("feature", Feature.CHAT.getValue()));
        }
        return scope;
    }

    private ResolvedScope scope(Identity identity, Session session) {
        ResolvedScope scope = scope(identity, session.contextId());
        if (!scope.scopeKey().equals(session.scopeKey())) {
            throw notFound();
        }
        return scope;
    }

    private Session session(Identity identity, UUID id) {
        return chats.find(id, identity.tenantId(), UUID.fromString(identity.uuid())).orElseThrow(ChatService::notFound);
    }

    private static ReportException notFound() {
        return new ReportException(ErrorCode.NOT_FOUND, "Not found.", "No chat session with this id.", Map.of());
    }

    private static ChatMessage replayed(Turn turn, String hash) {
        if (!turn.requestHash().equals(hash)) {
            throw Idempotency.conflict(turn.idempotencyKey());
        }
        return turn.assistant();
    }

    private static ReportException invalid(String description, String field) {
        return new ReportException(ErrorCode.INVALID_REQUEST, "The request is not valid.", description, Map.of("field", field));
    }
}
