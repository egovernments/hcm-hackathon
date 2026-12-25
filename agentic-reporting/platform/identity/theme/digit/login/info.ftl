<#import "template.ftl" as layout>
<@layout.registrationLayout displayMessage=false; section>
    <#assign out = message.summary = msg("successLogout")>
    <#if section = "header"><#if messageHeader??>${kcSanitize(msg("${messageHeader}"))?no_esc}<#else>${message.summary}</#if><#elseif section = "form">
        <#if out><p>${msg("signedOutMore")}</p><#elseif messageHeader?? || requiredActions??>
        <p>${message.summary}<#if requiredActions??><#list requiredActions>: <b><#items as x>${kcSanitize(msg("requiredAction.${x}"))?no_esc}<#sep>, </#items></b></#list></#if></p></#if>
        <#if !skipLink??>
            <#if pageRedirectUri?has_content><a class="dg-btn dg-btn-primary si-wide" href="${pageRedirectUri}">${msg("backToApplication")}</a>
            <#elseif actionUri?has_content><a class="dg-btn dg-btn-primary si-wide" href="${actionUri}">${msg("proceedWithAction")}</a>
            <#elseif (client.baseUrl)?has_content><a class="dg-btn dg-btn-primary si-wide" href="${client.baseUrl}">${msg("backToApplication")}</a></#if>
        </#if>
    </#if>
</@layout.registrationLayout>
