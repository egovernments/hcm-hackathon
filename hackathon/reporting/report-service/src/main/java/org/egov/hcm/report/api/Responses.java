package org.egov.hcm.report.api;

import java.util.UUID;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.model.ResponseInfo;

final class Responses {

    private Responses() {
    }

    static ResponseInfo successful(RequestInfo info) {
        return new ResponseInfo(ResponseInfo.StatusEnum.SUCCESSFUL)
                .apiId(info.getApiId()).ver(info.getVer()).msgId(info.getMsgId())
                .resMsgId(UUID.randomUUID().toString()).ts(System.currentTimeMillis());
    }
}
