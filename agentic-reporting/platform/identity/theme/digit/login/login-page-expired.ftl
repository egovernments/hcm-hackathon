<#import "template.ftl" as layout>
<@layout.registrationLayout; section>
    <#if section = "header">${msg("pageExpiredTitle")}<#elseif section = "form">
        <p>${msg("pageExpiredMsg1")}</p>
        <a class="dg-btn dg-btn-primary si-wide" id="loginRestartLink" href="${url.loginRestartFlowUrl}">${msg("startAgain")}</a>
        <a class="dg-btn dg-btn-text si-wide" id="loginContinueLink" href="${url.loginAction}">${msg("carryOn")}</a>
    </#if>
</@layout.registrationLayout>
