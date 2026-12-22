<#-- One frame for every page: top bar, one card, one note. The scripts are Keycloak's own (base/login/template.ftl, 26.8.2). -->
<#macro registrationLayout bodyClass="" displayInfo=false displayMessage=true displayRequiredFields=false>
<!DOCTYPE html>
<html lang="${lang!'en'}" data-theme="digit"<#if realm.internationalizationEnabled> dir="${(locale.rtl)?then('rtl','ltr')}"</#if>>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex, nofollow">
    <title><#nested "header"></title>
    <link rel="icon" href="data:,">
    <#list properties.styles?split(' ') as style>
    <link href="${url.resourcesPath}/${style}" rel="stylesheet">
    </#list>
    <script type="importmap">{ "imports": { "rfc4648": "${url.resourcesCommonPath}/vendor/rfc4648/rfc4648.js" } }</script>
    <#if scripts??><#list scripts as script>
    <script src="${script}"></script>
    </#list></#if>
    <script type="module">
        <#outputformat "JavaScript">
        import { startSessionPolling } from ${(url.resourcesPath + "/js/authChecker.js")?c};
        startSessionPolling(${url.ssoLoginInOtherTabsUrl?c});
        </#outputformat>
    </script>
    <#if authenticationSession??>
    <script type="module">
        <#outputformat "JavaScript">
        import { checkAuthSession } from ${(url.resourcesPath + "/js/authChecker.js")?c};
        checkAuthSession(${authenticationSession.authSessionIdHash?c});
        </#outputformat>
    </script>
    </#if>
</head>
<body class="dg-page si" data-page-id="login-${pageId}">
<#-- The logo's marked place. No real logo is used here. -->
<header class="dg-top"><span class="dg-logo-slot">Logo</span><span class="dg-top-name">${msg("productName")}</span></header>
<main class="si-main">
    <section class="dg-card">
        <div class="si-head">
            <p class="si-org">${realm.displayName!realm.name}</p>
            <h1 class="dg-title" id="kc-page-title"><#nested "header"></h1>
        </div>
        <#if auth?has_content && auth.showUsername() && !auth.showResetCredentials()>
            <#nested "show-username">
            <p class="si-who"><span id="kc-attempted-username">${auth.attemptedUsername}</span> <a class="dg-link" id="reset-login" href="${url.loginRestartFlowUrl}">${msg("notYou")}</a></p>
        </#if>
        <#if displayMessage && message?has_content && (message.type != 'warning' || !isAppInitiatedAction??)>
            <div class="dg-alert" role="alert"<#if message.type = 'error' || message.type = 'warning' || message.type = 'success'> data-kind="${message.type}"</#if>><p>${kcSanitize(message.summary)?no_esc}</p></div>
        </#if>
        <#nested "form">
        <#if auth?has_content && auth.showTryAnotherWayLink()>
            <form id="kc-select-try-another-way-form" action="${url.loginAction}" method="post"><button class="dg-btn dg-btn-text" name="tryAnotherWay" value="on">${msg("doTryAnotherWay")}</button></form>
        </#if>
        <#if switchOrganizationEnabled?? && switchOrganizationEnabled>
            <form id="kc-switch-organization-form" action="${url.loginAction}" method="post"><button class="dg-btn dg-btn-text" name="switchOrganization" value="true">${msg("doSwitchOrganization")}</button></form>
        </#if>
        <#nested "socialProviders">
        <#if displayInfo><div id="kc-info"><#nested "info"></div></#if>
    </section>
    <#-- Set on a realm only when all its people are invented: ./identity does it from tenants/CODE.json, "madeUpPeople". -->
    <#if (realm.attributes['madeUpPeople']!'') = 'true'><p class="si-demo">${msg("madeUp")}</p></#if>
</main>
</body>
</html>
</#macro>
