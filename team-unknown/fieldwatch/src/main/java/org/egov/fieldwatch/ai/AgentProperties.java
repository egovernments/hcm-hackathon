package org.egov.fieldwatch.ai;

import java.time.Duration;
import java.time.LocalTime;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The AI agent, a service of its own. See fieldwatch-agent/openapi.yaml.
 *
 * @param url           empty: no AI. Checks, flags and alerts are the same, and suggestions come from counting.
 * @param token         this tenant's token. Set in the environment only.
 * @param retries       waits before each new try when a call failed, so three waits mean three retries
 * @param every         time between two looks for something new to ask, in real time
 * @param showFlagOrder show the suggested order of flags. When off, it is only saved, so it can be compared with the decisions first.
 * @param adviceAt      time of the campaign day from which advice for that day is made. Records that arrived later are not in it.
 * @param adviceAreas   most areas that get advice for one day
 */
@ConfigurationProperties("fieldwatch.agent")
public record AgentProperties(String url, String token, Duration timeout, List<Duration> retries, Duration every, boolean showFlagOrder,
                              LocalTime adviceAt, int adviceAreas) {}
