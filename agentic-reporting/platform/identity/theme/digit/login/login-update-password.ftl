<#import "template.ftl" as layout>
<#assign badNew = messagesPerField.existsError('password') badAgain = messagesPerField.existsError('password-confirm')>
<#-- Keycloak puts "too short" and the like in the page's message, not beside the field. Its opening warning says what our first line says, so only errors show. -->
<@layout.registrationLayout displayMessage=(message?? && message.type = 'error' && !badNew && !badAgain); section>
    <#if section = "header">${msg("updatePasswordTitle")}<#elseif section = "form">
        <p class="si-lead"><#if isAppInitiatedAction??>${msg("updatePasswordOwn")}<#else>${msg("updatePasswordMessage")}</#if></p>
        <form id="kc-passwd-update-form" class="si-form" onsubmit="login.disabled = true; return true;" action="${url.loginAction}" method="post">
            <#-- Lets a password manager save the new password under the right name -->
            <input type="text" name="username" value="${(auth.attemptedUsername)!''}" autocomplete="username" readonly hidden>
            <div class="dg-field">
                <label for="password-new" class="dg-label">${msg("passwordNew")}</label>
                <#if (passwordPolicies.length)??><p class="dg-hint" id="rules">${msg("passwordRules", passwordPolicies.length)}</p></#if>
                <div class="si-secret" dir="ltr">
                    <input type="password" id="password-new" name="password-new" class="dg-input" autofocus autocomplete="new-password" aria-describedby="rules input-error-password"<#if badNew> aria-invalid="true"</#if>>
                    <button class="dg-btn dg-btn-text" type="button" data-show="password-new password-confirm" aria-controls="password-new password-confirm" aria-pressed="false" hidden>${msg("showPassword")}</button>
                </div>
                <#if badNew><p id="input-error-password" class="dg-error" role="alert"><span class="dg-i" data-i="error" aria-hidden="true"></span><span>${kcSanitize(messagesPerField.get('password'))?no_esc}</span></p></#if>
            </div>
            <div class="dg-field">
                <label for="password-confirm" class="dg-label">${msg("passwordConfirm")}</label>
                <input type="password" id="password-confirm" name="password-confirm" class="dg-input" autocomplete="new-password" aria-describedby="input-error-password-confirm"<#if badAgain> aria-invalid="true"</#if>>
                <#if badAgain><p id="input-error-password-confirm" class="dg-error" role="alert"><span class="dg-i" data-i="error" aria-hidden="true"></span><span>${kcSanitize(messagesPerField.get('password-confirm'))?no_esc}</span></p></#if>
            </div>
            <label class="si-check"><input type="checkbox" id="logout-sessions" name="logout-sessions" value="on"> ${msg("logoutOtherSessions")}</label>
            <button name="login" class="dg-btn dg-btn-primary si-wide" type="submit">${msg("savePassword")}</button>
            <#if isAppInitiatedAction??><button class="dg-btn dg-btn-text" type="submit" name="cancel-aia" value="true">${msg("doCancel")}</button></#if>
        </form>
        <script type="module" src="${url.resourcesPath}/js/show.js"></script>
    </#if>
</@layout.registrationLayout>
