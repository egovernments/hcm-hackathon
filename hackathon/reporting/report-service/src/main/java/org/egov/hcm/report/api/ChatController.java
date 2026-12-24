package org.egov.hcm.report.api;

import java.time.ZoneOffset;
import org.egov.hcm.report.core.chat.ChatService;
import org.egov.hcm.report.core.insight.InsightViews;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.model.ChatMessageCreateRequest;
import org.egov.hcm.report.model.ChatMessageResponse;
import org.egov.hcm.report.model.ChatSession;
import org.egov.hcm.report.model.ChatSession.StatusEnum;
import org.egov.hcm.report.model.ChatSessionCreateRequest;
import org.egov.hcm.report.model.ChatSessionCreateResponse;
import org.egov.hcm.report.model.ChatSessionGetRequest;
import org.egov.hcm.report.model.ChatSessionGetResponse;
import org.egov.hcm.report.store.ChatRepository.Session;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ChatController implements ChatApi {

    private final ChatService chat;

    public ChatController(ChatService chat) {
        this.chat = chat;
    }

    @Override
    public ResponseEntity<ChatSessionCreateResponse> createChatSession(ChatSessionCreateRequest request) {
        ChatService.Opened opened = chat.open(request);
        return ResponseEntity.ok(new ChatSessionCreateResponse(Responses.ok(request.getRequestInfo()), model(opened.session()),
                InsightViews.cards(opened.cards(), 0), opened.questions()));
    }

    @Override
    public ResponseEntity<ChatSessionGetResponse> getChatSession(ChatSessionGetRequest request) {
        ChatService.History found = chat.history(Identity.of(request.getRequestInfo(), request.getTenantId()), request.getId(),
                request.getLimit() == null ? 20 : request.getLimit());
        return ResponseEntity.ok(new ChatSessionGetResponse(Responses.ok(request.getRequestInfo()), model(found.session()), found.messages()));
    }

    @Override
    public ResponseEntity<ChatMessageResponse> createChatMessage(ChatMessageCreateRequest request) {
        ChatService.Sent sent = chat.send(request);
        return ResponseEntity.ok(new ChatMessageResponse(Responses.ok(request.getRequestInfo()), sent.message()).budget(sent.budget()));
    }

    private ChatSession model(Session s) {
        return new ChatSession(s.id(), s.tenantId(), s.contextId(), s.owner(), s.createdAt().atOffset(ZoneOffset.UTC))
                .scopeKey(s.scopeKey()).locale(s.locale()).timezone(s.timezone())
                .expiresAt(chat.expiresAt(s).atOffset(ZoneOffset.UTC)).status(chat.closed(s) ? StatusEnum.CLOSED : StatusEnum.ACTIVE);
    }
}
