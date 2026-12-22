<#import "template.ftl" as layout>
<@layout.registrationLayout; section>
    <#if section = "header">${msg("logoutConfirmTitle")}<#elseif section = "form">
        <p>${msg("logoutConfirmHeader")}</p>
        <form class="si-form" action="${url.logoutConfirmAction}" onsubmit="confirmLogout.disabled = true; return true;" method="POST">
            <input type="hidden" name="session_code" value="${logoutConfirm.code}">
            <button class="dg-btn dg-btn-primary si-wide" name="confirmLogout" id="kc-logout" type="submit">${msg("doLogout")}</button>
        </form>
        <#if !logoutConfirm.skipLink && (client.baseUrl)?has_content><a class="dg-link" href="${client.baseUrl}">${msg("backToApplication")}</a></#if>
    </#if>
</@layout.registrationLayout>
