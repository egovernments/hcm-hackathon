<#import "template.ftl" as layout>
<#import "passkeys.ftl" as passkeys>
<#assign bad = messagesPerField.existsError('username','password')>
<@layout.registrationLayout displayMessage=!bad displayInfo=realm.password && realm.registrationAllowed && !registrationDisabled??; section>
    <#if section = "header">${msg("loginAccountTitle")}<#elseif section = "form">
        <#if (client.clientId)??><#assign tool = msg("tool." + client.clientId)><#if !tool?starts_with("tool.")><p class="si-lead">${msg("toOpen", tool)}</p></#if></#if>
        <#if realm.password>
        <form id="kc-form-login" class="si-form" onsubmit="login.disabled = true; return true;" action="${url.loginAction}" method="post">
            <#if bad><div class="dg-alert" data-kind="error" role="alert" id="input-error"><p>${kcSanitize(messagesPerField.getFirstError('username','password'))?no_esc}</p></div></#if>
            <#if !usernameHidden??>
            <div class="dg-field">
                <label for="username" class="dg-label"><#if !realm.loginWithEmailAllowed>${msg("username")}<#elseif !realm.registrationEmailAsUsername>${msg("usernameOrEmail")}<#else>${msg("email")}</#if></label>
                <input id="username" class="dg-input" name="username" value="${(login.username!'')}" type="text" autofocus autocapitalize="none" spellcheck="false" dir="ltr"
                       autocomplete="${(enableWebAuthnConditionalUI?has_content)?then('username webauthn', 'username')}"<#if bad> aria-invalid="true" aria-describedby="input-error"</#if>>
            </div>
            </#if>
            <div class="dg-field">
                <label for="password" class="dg-label">${msg("password")}</label>
                <div class="si-secret" dir="ltr">
                    <input id="password" class="dg-input" name="password" type="password" autocomplete="current-password"<#if usernameHidden??> autofocus</#if><#if bad> aria-invalid="true" aria-describedby="input-error"</#if>>
                    <button class="dg-btn dg-btn-text" type="button" data-show="password" aria-controls="password" aria-pressed="false" hidden>${msg("showPassword")}</button>
                </div>
            </div>
            <#if realm.rememberMe && !usernameHidden??>
                <label class="si-check"><input id="rememberMe" name="rememberMe" type="checkbox"<#if login.rememberMe??> checked</#if>> ${msg("rememberMe")}</label>
            </#if>
            <input type="hidden" id="id-hidden-input" name="credentialId"<#if auth.selectedCredential?has_content> value="${auth.selectedCredential}"</#if>>
            <button class="dg-btn dg-btn-primary si-wide" name="login" id="kc-login" type="submit">${msg("doLogIn")}</button>
            <p class="dg-hint"><#if realm.resetPasswordAllowed><a class="dg-link" href="${url.loginResetCredentialsUrl}">${msg("doForgotPassword")}</a><#else>${msg("forgotAsk")}</#if></p>
        </form>
        </#if>
        <@passkeys.conditionalUIData />
        <script type="module" src="${url.resourcesPath}/js/show.js"></script>
    <#elseif section = "info">
        <#if realm.password && realm.registrationAllowed && !registrationDisabled??><p>${msg("noAccount")} <a class="dg-link" href="${url.registrationUrl}">${msg("doRegister")}</a></p></#if>
    <#elseif section = "socialProviders">
        <#if realm.password && social?? && social.providers?has_content>
            <h2 class="dg-h3">${msg("identity-provider-login-label")}</h2>
            <#list social.providers as p><a class="dg-btn si-wide" id="social-${p.alias}" href="${p.loginUrl}">${p.displayName!}</a></#list>
        </#if>
    </#if>
</@layout.registrationLayout>
