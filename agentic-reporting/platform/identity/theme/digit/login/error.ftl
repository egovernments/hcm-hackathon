<#import "template.ftl" as layout>
<@layout.registrationLayout displayMessage=false; section>
    <#if section = "header">${msg("errorTitle")}<#elseif section = "form">
        <div class="dg-alert" data-kind="error" id="kc-error-message"><p>${kcSanitize(message.summary)?no_esc}</p></div>
        <#if traceId??><p class="dg-hint" id="traceId">${msg("traceIdSupportMessage", traceId)}</p></#if>
        <#if !skipLink?? && (client.baseUrl)?has_content><a class="dg-btn dg-btn-primary si-wide" id="backToApplication" href="${client.baseUrl}">${msg("backToApplication")}</a><#else><p>${msg("startAgainThere")}</p></#if>
    </#if>
</@layout.registrationLayout>
