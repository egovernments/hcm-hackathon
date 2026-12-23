package org.egov.fieldwatch.web.access;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.util.RawValue;
import java.util.Locale;
import java.util.Map;
import java.util.function.UnaryOperator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.store.DemoTeam;
import org.springframework.core.MethodParameter;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.converter.json.AbstractJackson2HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

/** Users see a distributor of the demo team by name, such as distributor_05. The flags, the checks and the AI only have the pseudonym. */
@RestControllerAdvice(basePackages = "org.egov.fieldwatch")
@RequiredArgsConstructor
public class WorkerNames implements ResponseBodyAdvice<Object> {
    private static final Pattern PSEUDONYM = Pattern.compile("(?<![\\p{Alnum}-])W-[\\p{Alnum}-]+");
    private static final Pattern TYPED = Pattern.compile("(?U)\\b\\p{L}+[ _-]?\\d{1,2}\\b");

    private final DemoTeam team;
    private final ObjectMapper json;

    /** A question with pseudonyms for the names in it. "Distributor 5" is distributor_05 too. */
    public String toPseudonyms(String text) {
        if (text == null) return null;
        Map<String, String> pseudonyms = team.names().entrySet().stream().collect(Collectors.toMap(e -> plain(e.getValue()), Map.Entry::getKey));
        return replace(TYPED, text, name -> pseudonyms.get(plain(name)));
    }

    private static String plain(String name) {
        return name.toLowerCase(Locale.ROOT).replaceFirst("[ _-]?0*(\\d+)$", "$1");
    }

    private static String replace(Pattern pattern, String text, UnaryOperator<String> to) {
        return pattern.matcher(text).replaceAll(m -> {
            String found = to.apply(m.group());
            return Matcher.quoteReplacement(found == null ? m.group() : found);
        });
    }

    @Override
    public boolean supports(MethodParameter method, Class<? extends HttpMessageConverter<?>> converter) {
        return AbstractJackson2HttpMessageConverter.class.isAssignableFrom(converter);
    }

    @Override
    public Object beforeBodyWrite(Object body, MethodParameter method, MediaType type, Class<? extends HttpMessageConverter<?>> converter,
                                  ServerHttpRequest request, ServerHttpResponse response) {
        if (body == null) return null;
        try {
            String text = json.writeValueAsString(body);
            if (!PSEUDONYM.matcher(text).find()) return body; // health must answer without our database
            Map<String, String> names = team.names();
            return names.isEmpty() ? body : new RawValue(replace(PSEUDONYM, text, names::get));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("The answer could not be written", e);
        }
    }
}
