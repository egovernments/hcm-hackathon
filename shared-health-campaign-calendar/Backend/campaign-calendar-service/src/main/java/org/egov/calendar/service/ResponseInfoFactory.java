package org.egov.calendar.service;

import org.egov.calendar.web.models.RequestInfo;
import org.egov.calendar.web.models.ResponseInfo;

import java.util.UUID;

public final class ResponseInfoFactory {

    private ResponseInfoFactory() {
    }

    public static ResponseInfo create(RequestInfo requestInfo, boolean success) {
        return ResponseInfo.builder()
                .apiId(requestInfo != null ? requestInfo.getApiId() : null)
                .ver(requestInfo != null ? requestInfo.getVer() : null)
                .msgId(requestInfo != null ? requestInfo.getMsgId() : null)
                .ts(System.currentTimeMillis())
                .resMsgId(UUID.randomUUID().toString())
                .status(success ? "successful" : "failed")
                .build();
    }
}
